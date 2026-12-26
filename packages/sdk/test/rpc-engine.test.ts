import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vite-plus/test";
import type { IdGenerator, Role, Scheduler, SessionEvent } from "../src/index.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { createEngine } from "../src/rpc/engine.js";
import type { CallHistory } from "../src/rpc/engine.js";
import type { Channel, InboundMessage, OutboundMessage } from "../src/rpc/messages.js";
import { createHistory } from "../src/rpc/history.js";
import type { Handling } from "../src/rpc/inbound.js";
import { resolveDeadlines, resolveLimits } from "../src/rpc/outbound.js";
import { systemClock } from "../src/rpc/ports.js";
import { createVirtualTime } from "../src/testing/index.js";
import { countingIds, handling, offer21, reported } from "./session-peer.js";

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const stream = "NotifyPeriodicEventStream";
const streamed = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "1" }] };
const accepted = { status: "Accepted" };
const soon = { type: "Immediate" };

/** An engine over a channel of another binding: a text is a key, and is no JSON. */
function open(
  role: Role,
  options: {
    readonly write?: () => Promise<void>;
    readonly rawOf?: (message: OutboundMessage) => string;
    readonly ids?: IdGenerator;
    readonly history?: CallHistory;
    readonly scheduler?: Scheduler;
    readonly handling?: Handling;
  } = {},
) {
  const time = createVirtualTime();
  const texts = new Map<string, OutboundMessage>();
  const written: (OutboundMessage | undefined)[] = [];
  let listener!: Parameters<Channel["subscribe"]>[0];
  const channel: Channel = {
    encode(message) {
      const payload = "payload" in message ? message.payload : message.details;
      if (payload === undefined) return { ok: false, error: "nothing to carry" };
      const raw = options.rawOf?.(message) ?? `<text ${texts.size}>`;
      texts.set(raw, message);
      return { ok: true, value: { raw, payload } };
    },
    write: options.write ?? (async (raw) => void written.push(texts.get(raw))),
    subscribe: (subscribed) => {
      listener = subscribed;
    },
  };
  const engine = createEngine({
    scope: {
      version: "2.1",
      binding: "json",
      role,
      offer: offerInternals(offer21) as unknown as OfferInternals,
    },
    channel,
    ids: options.ids ?? countingIds(),
    clock: systemClock,
    scheduler: options.scheduler ?? time.scheduler,
    history: options.history ?? createHistory(),
    limits: resolveLimits(),
    deadlines: resolveDeadlines(),
    handling: options.handling ?? handling,
  });
  const events: ReturnType<typeof reported>[] = [];
  const off = engine.onEvent((event: SessionEvent) => void events.push(reported(event)));
  return {
    engine,
    time,
    written,
    events,
    off,
    close: () => listener.closed(),
    receive: async (message: InboundMessage) => {
      listener.message(message);
      await turn();
    },
  };
}

const frame = (direction: string, messageType: number, messageId: string) => ({
  type: "frame",
  direction,
  messageType,
  messageId,
});

const queued = (messageType: number, messageId: string) => ({
  type: "message-queued",
  messageType,
  messageId,
});

describe("an engine over any channel", () => {
  it("settles a CALL with its reply", async () => {
    const { engine, written, events, receive } = open("csms");
    const { messageId, outcome } = engine.submit("Reset", soon);
    expect(messageId).toBe("1");
    expect(written).toEqual([{ kind: "call", messageId, action: "Reset", payload: soon }]);
    await turn();
    await receive({ kind: "result", messageId: "other", payload: accepted });
    await receive({ kind: "result", messageId, payload: accepted });
    await expect(outcome).resolves.toEqual({ ok: true, value: accepted });
    expect(events).toEqual([
      queued(2, "1"),
      frame("outgoing", 2, "1"),
      frame("incoming", 3, "other"),
      { type: "late-response", messageType: 3, messageId: "other", reply: "unmatched" },
      frame("incoming", 3, "1"),
    ]);
  });

  it("settles a CALL with its error", async () => {
    const { engine, receive } = open("csms");
    const { outcome } = engine.submit("Reset", soon);
    const error = { code: "InternalError", description: "why", details: { at: 1 } };
    await receive({ kind: "error", messageId: "1", ...error });
    await expect(outcome).resolves.toEqual({ ok: false, error: { kind: "remote", ...error } });
  });

  it("settles a CALL with its invalid or refused reply", async () => {
    const { engine, events, receive } = open("csms");
    const operations = [1, 2].map(() => engine.submit("Reset", soon));
    await receive({ kind: "result", messageId: "1", payload: {} });
    await receive({
      kind: "refused",
      reason: "invalid-error",
      message: "no error",
      refused: "error",
      messageId: "2",
    });
    const outcomes = await Promise.all(operations.map(({ outcome }) => outcome));
    expect(outcomes).toMatchObject([
      { error: { kind: "invalid-response", failure: expect.anything() } },
      { error: { kind: "invalid-response", message: "no error" } },
    ]);
    expect(events.filter(({ type }) => type === "invalid-response")).toHaveLength(2);
  });

  it("answers the CALLs of its peer, with a handler, without, or refused", async () => {
    const { engine, written, receive } = open("station");
    const handler = vi.fn(() => accepted);
    const unregister = engine.register("call", [["Reset", handler]]);
    const incoming = { kind: "call", messageId: "a-1", action: "Reset", payload: soon } as const;
    await receive(incoming);
    unregister();
    await receive(incoming);
    const due = { kind: "error", messageId: "-1", code: "RpcFrameworkError" } as const;
    await receive({ kind: "refused", reason: "invalid-json", message: "no text", due });
    expect(handler.mock.calls).toEqual([[soon, expect.objectContaining({ messageId: "a-1" })]]);
    const error = { kind: "error", description: "", details: {} };
    expect(written).toEqual([
      { kind: "result", messageId: "a-1", payload: accepted },
      { ...error, messageId: "a-1", code: "NotSupported" },
      { ...error, messageId: "-1", code: "RpcFrameworkError" },
    ]);
  });

  it("sends a SEND, and gives it to its handler", async () => {
    const station = open("station");
    await expect(station.engine.send(stream, streamed)).resolves.toEqual({
      ok: true,
      value: { messageId: "1", taken: true },
    });
    const message = { kind: "send", messageId: "1", action: stream, payload: streamed } as const;
    expect(station.written).toEqual([message]);
    expect(station.events).toEqual([queued(6, "1"), frame("outgoing", 6, "1")]);

    const csms = open("csms");
    const handler = vi.fn();
    csms.engine.register("send", [[stream, handler]]);
    await csms.receive(message);
    expect(handler.mock.calls).toEqual([[streamed, expect.objectContaining({ messageId: "1" })]]);
    expect(csms.written).toEqual([]);
  });

  it("writes nothing that cannot be encoded, is invalid or is not for its role", async () => {
    const { engine, written, events } = open("station");
    const failures = [
      [undefined, { kind: "transport", cause: "nothing to carry" }],
      [{}, { kind: "invalid-payload", failure: expect.anything() }],
    ] as const;
    for (const [payload, error] of failures) {
      const call = engine.submit("BootNotification", payload).outcome;
      await expect(call).resolves.toEqual({ ok: false, error });
      await expect(engine.send(stream, payload)).resolves.toEqual({ ok: false, error });
    }
    const unsupported = { ok: false, error: { kind: "unsupported-action" } };
    for (const action of ["Reset", "Nothing", stream]) {
      await expect(engine.submit(action, soon).outcome).resolves.toEqual(unsupported);
    }
    await expect(engine.send("BootNotification", {})).resolves.toEqual(unsupported);
    expect([written, events]).toEqual([[], []]);
  });

  it("gives the cause of a channel that does not write", async () => {
    const { engine } = open("station", { write: () => Promise.reject(new Error("gone")) });
    const error = { kind: "outcome-unknown", reason: "transport", cause: new Error("gone") };
    const failure = { ok: false, error };
    await expect(engine.send(stream, streamed)).resolves.toEqual(failure);
    await expect(engine.submit("Heartbeat", {}).outcome).resolves.toEqual(failure);
  });

  it("registers one handler for each action that its peer may send", async () => {
    const { engine, written, receive } = open("station");
    const actions = [
      ["call", "Nothing"],
      ["call", "BootNotification"],
      ["send", stream],
      ["send", "Reset"],
    ] as const;
    for (const [kind, action] of actions) {
      expect(() => engine.register(kind, [[action, () => accepted]])).toThrow(TypeError);
    }
    const unregister = engine.register("call", [["Reset", () => ({ status: "Rejected" })]]);
    expect(() => engine.register("call", [["Reset", () => accepted]])).toThrow(
      "already registered",
    );
    unregister();
    engine.register("call", [["Reset", () => accepted]]);
    // Removes its own handler only.
    unregister();
    await receive({ kind: "call", messageId: "a-1", action: "Reset", payload: soon });
    expect(written).toEqual([{ kind: "result", messageId: "a-1", payload: accepted }]);
  });

  it("reports no event to a listener that was removed, and survives a closed channel", async () => {
    const { engine, events, off, close } = open("station");
    close();
    off();
    await engine.send(stream, streamed);
    expect(events).toEqual([]);
  });

  it("encodes no refusal of a CALL whose event ends the connection", async () => {
    const encoded: OutboundMessage[] = [];
    const rawOf = (message: OutboundMessage) => `<text ${encoded.push(message)}>`;
    const { engine, events, close, receive } = open("station", { rawOf });
    const call = { kind: "call", messageId: "a-1", action: "Nothing", payload: {} } as const;
    await receive(call);
    expect(encoded).toMatchObject([{ kind: "error", messageId: "a-1" }]);
    engine.onEvent(close);
    await receive({ ...call, messageId: "a-2" });
    expect(encoded).toHaveLength(1);
    expect(events.at(-1)).toEqual(frame("incoming", 2, "a-2"));
  });
});

/** Writes that the test ends itself. */
function heldWrites() {
  const writes: { readonly resolve: () => void; readonly reject: (cause: unknown) => void }[] = [];
  const write = () =>
    new Promise<void>((resolve, reject) => {
      writes.push({ resolve, reject });
    });
  return { writes, write };
}

describe("the operations of an engine", () => {
  it("are followed as they go, one CALL at a time", async () => {
    const { engine, written, receive, time } = open("csms");
    const [first, second] = [1, 2].map(() => engine.submit("Reset", soon));
    expect([first!.state, second!.state]).toEqual(["writing", "queued"]);
    await turn();
    expect([first!.state, second!.state]).toEqual(["awaiting-response", "queued"]);
    expect(written).toHaveLength(1);
    await receive({ kind: "result", messageId: "1", payload: accepted });
    expect([first!.state, second!.state]).toEqual(["completed", "awaiting-response"]);
    await receive({ kind: "result", messageId: "2", payload: {} });
    expect(second!.state).toBe("failed");
    await expect(second!.outcome).resolves.toMatchObject({ error: { kind: "invalid-response" } });
    expect(time.pending).toBe(0);
  });

  it("are canceled while they wait, and nothing is written", async () => {
    const { engine, written, time, receive } = open("csms");
    engine.submit("Reset", soon);
    const waiting = engine.submit("Reset", soon);
    waiting.cancel("why");
    expect(waiting.state).toBe("canceled");
    await expect(waiting.outcome).resolves.toEqual({
      ok: false,
      error: { kind: "canceled", cause: "why" },
    });
    await receive({ kind: "result", messageId: "1", payload: accepted });
    expect([written.length, time.pending]).toEqual([1, 0]);
  });

  it("have an id, a final state and an inert cancel when they are refused at once", async () => {
    const { engine } = open("csms");
    const refused = [
      [engine.submit("Nothing", soon), "unsupported-action"],
      [engine.submit("Reset", {}), "invalid-payload"],
      [engine.submit("Reset", undefined), "transport"],
    ] as const;
    expect(refused.map(([{ messageId }]) => messageId)).toEqual(["1", "2", "3"]);
    for (const [operation, kind] of refused) {
      operation.cancel("why");
      expect(operation.state).toBe("failed");
      await expect(operation.outcome).resolves.toMatchObject({ error: { kind } });
    }
  });

  it("end at the deadlines of the scheduler, without one left behind", async () => {
    const held = heldWrites();
    const { engine, time } = open("csms", held);
    const writing = engine.submit("Reset", soon);
    const queued = engine.submit("Reset", soon);
    await time.advance(10_000);
    await expect(writing.outcome).resolves.toEqual({
      ok: false,
      error: { kind: "outcome-unknown", reason: "write-deadline" },
    });
    await time.advance(50_000);
    await expect(queued.outcome).resolves.toEqual({
      ok: false,
      error: { kind: "deadline", deadline: "queue" },
    });
    // The peer has the first CALL from here, and keeps its place until it times out.
    held.writes[0]!.resolve();
    await turn();
    const unanswered = engine.submit("Reset", soon);
    await time.advance(30_000);
    held.writes[1]!.resolve();
    await time.advance(30_000);
    await expect(unanswered.outcome).resolves.toEqual({
      ok: false,
      error: { kind: "outcome-unknown", reason: "response-deadline" },
    });
    expect(time.pending).toBe(0);
  });

  it("report the text of a CALL that was canceled before its write ended", async () => {
    const held = heldWrites();
    const { engine, events, receive } = open("csms", held);
    const { cancel, outcome } = engine.submit("Reset", soon);
    cancel();
    await expect(outcome).resolves.toMatchObject({ error: { kind: "outcome-unknown" } });
    const ended = { type: "unanswered-call", messageId: "1", action: "Reset" };
    expect(events).toEqual([queued(2, "1"), { ...ended, sent: "unknown", reason: "canceled" }]);
    held.writes[0]!.resolve();
    await turn();
    expect(events.slice(2)).toEqual([frame("outgoing", 2, "1")]);
    await receive({ kind: "result", messageId: "1", payload: accepted });
  });

  it("take the next id of a generator that repeats one", async () => {
    const given = ["1", "1", "2", "2", "3"];
    const { engine, written, receive } = open("station", { ids: { next: () => given.shift()! } });
    const operation = engine.submit("Heartbeat", {});
    await turn();
    await engine.send(stream, streamed);
    await expect(engine.send(stream, streamed)).resolves.toMatchObject({
      value: { messageId: "3" },
    });
    expect(written.map((message) => message?.messageId)).toEqual(["1", "2", "3"]);
    await receive({ kind: "error", messageId: "1", code: "", description: "", details: {} });
    expect(operation.state).toBe("failed");
  });

  it("throw on a generator that gives nothing else", async () => {
    const { engine, receive } = open("station", { ids: { next: () => "1" } });
    engine.submit("Heartbeat", {});
    expect(() => engine.submit("Heartbeat", {})).toThrow("16 ids in a row");
    await expect(engine.send(stream, streamed)).rejects.toThrow("16 ids in a row");
    await receive({ kind: "error", messageId: "1", code: "", description: "", details: {} });
  });
});

describe("a reply that settles nothing", () => {
  const late = (messageType: 3 | 4, messageId: string, reply: string) => ({
    type: "late-response",
    messageType,
    messageId,
    ...(reply !== "unmatched" && { action: "Reset" }),
    reply,
  });
  const result = (messageId: string) => ({ kind: "result", messageId, payload: accepted }) as const;
  const failure = (messageId: string) =>
    ({ kind: "error", messageId, code: "InternalError", description: "", details: {} }) as const;

  it("is reported as late, duplicate or unmatched, refused or not", async () => {
    const { engine, events, receive, time } = open("csms");
    engine.submit("Reset", soon).cancel();
    await turn();
    const refused = { kind: "refused", reason: "invalid-arity", message: "" } as const;
    await receive(result("1"));
    await receive(failure("1"));
    await receive({ ...refused, refused: "result", messageId: "1" });
    await receive({ ...refused, refused: "error", messageId: "other" });
    await receive({ ...refused, refused: "result-error", messageId: "other" });
    await receive({ ...refused, refused: "result" });
    const unusable = { ...refused, reason: "invalid-message-id" } as const;
    await receive({ ...unusable, refused: "result", messageId: "" });
    const reports = events.filter(({ type }) => type === "late-response");
    expect(reports).toEqual([
      late(3, "1", "late"),
      late(4, "1", "duplicate"),
      late(3, "1", "duplicate"),
      late(4, "other", "unmatched"),
    ]);
    expect(events.filter(({ type }) => type === "invalid-response")).toEqual([]);
    expect(time.pending).toBe(0);
  });

  it("is unmatched on a connection that shares the history of its CALL", async () => {
    const history: CallHistory = createHistory();
    const [old, current] = [0, 1].map(() => open("csms", { history }));
    const operation = old!.engine.submit("Reset", soon);
    await turn();
    await current!.receive(result("1"));
    expect(current!.events.slice(1)).toEqual([late(3, "1", "unmatched")]);
    expect(operation.state).toBe("awaiting-response");
    await old!.receive(result("1"));
    expect(operation.state).toBe("completed");
  });
});

describe("a response that is not handed over", () => {
  const incoming = (messageId: string) =>
    ({ kind: "call", messageId, action: "Reset", payload: soon }) as const;
  const unknownAction = (messageId: string) =>
    ({ kind: "call", messageId, action: "Nothing", payload: {} }) as const;
  const writeFailure = (messageId: string, messageType = 4) => ({
    type: "write-failure",
    messageType,
    messageId,
  });

  it.each([
    [2 ** 20, "result"],
    [2 ** 20 + 1, "error"],
  ] as const)("is InternalError instead when its text has %i bytes (%s)", async (bytes, kind) => {
    const rawOf = (message: OutboundMessage) =>
      message.kind === "result" ? "x".repeat(bytes) : "<error>";
    const { engine, written, events, receive } = open("station", { rawOf });
    engine.register("call", [["Reset", () => accepted]]);
    await receive(incoming("a-1"));
    const tooLarge = kind === "error";
    expect(written).toMatchObject([{ kind, ...(tooLarge && { code: "InternalError" }) }]);
    const fault = { type: "handler-error", reason: "response", messageId: "a-1", action: "Reset" };
    expect(events.slice(1)).toEqual([
      ...(tooLarge ? [fault] : []),
      queued(tooLarge ? 4 : 3, "a-1"),
      frame("outgoing", tooLarge ? 4 : 3, "a-1"),
    ]);
  });

  it("is a write failure when InternalError is too large too", async () => {
    const { engine, written, events, receive } = open("station", {
      rawOf: () => "x".repeat(2 ** 20 + 1),
    });
    engine.register("call", [["Reset", () => accepted]]);
    await receive(incoming("a-1"));
    expect(written).toEqual([]);
    expect(events.slice(1)).toEqual([
      { type: "handler-error", reason: "response", messageId: "a-1", action: "Reset" },
      // A reply has no action in it: the peer's CALL named it.
      { type: "queue-full", messageType: 4, messageId: "a-1", bound: "bytes" },
      writeFailure("a-1"),
    ]);
  });

  it("is one write failure each, whatever the reason", async () => {
    const held = heldWrites();
    const { time, events, receive } = open("station", held);
    const failures = () => events.filter(({ type }) => type === "write-failure");
    // One is written, 64 wait and there is no room for the last one.
    for (let index = 0; index <= 65; index += 1) await receive(unknownAction(`a-${index}`));
    expect(failures()).toEqual([writeFailure("a-65")]);
    // Unknown for the first one, and given up for the others.
    await time.advance(10_000);
    expect(failures()).toHaveLength(66);
    expect(new Set(failures().map((event) => JSON.stringify(event))).size).toBe(66);
    held.writes[0]!.reject(new Error("gone"));
    await turn();
    await receive(unknownAction("b"));
    held.writes[1]!.reject(new Error("gone"));
    await turn();
    expect(failures().slice(66)).toEqual([writeFailure("b")]);
    expect(held.writes).toHaveLength(2);
    expect(time.pending).toBe(0);
  });

  it("is a write failure, then a frame when the write ends late", async () => {
    const held = heldWrites();
    const { time, events, receive } = open("station", held);
    await receive(unknownAction("a-1"));
    await time.advance(10_000);
    expect(events).toEqual([frame("incoming", 2, "a-1"), queued(4, "a-1"), writeFailure("a-1")]);
    held.writes[0]!.resolve();
    await turn();
    // The peer has the reply after all.
    expect(events.slice(3)).toEqual([frame("outgoing", 4, "a-1")]);
    expect(time.pending).toBe(0);
  });

  it("is a write failure when the scheduler throws", async () => {
    const cause = new Error("no timer");
    const scheduler = {
      schedule() {
        throw cause;
      },
    };
    const { engine, written, events, receive } = open("station", {
      scheduler,
      // A handler without a timer: only the writes have one.
      handling: { ...handling, limits: { ...handling.limits, deadlineMs: null } },
    });
    engine.register("call", [["Reset", () => accepted]]);
    await receive(incoming("a-1"));
    await receive(unknownAction("a-2"));
    expect(written).toEqual([]);
    expect(events).toEqual([
      frame("incoming", 2, "a-1"),
      writeFailure("a-1", 3),
      frame("incoming", 2, "a-2"),
      writeFailure("a-2"),
    ]);
    // A SEND has a caller to tell.
    await expect(engine.send(stream, streamed)).rejects.toBe(cause);
  });
});

// What a consumer builds on the engine (a simulator, a CLI, a gateway) and a
// binding depend on it, and not the other way round.
it("the engine reaches no session, no binding and nothing of its consumers", () => {
  const source = new URL("../src/", import.meta.url);
  const reached = new Set<string>();
  const visit = (url: URL): void => {
    const path = fileURLToPath(url).slice(fileURLToPath(source).length);
    if (reached.has(path)) return;
    reached.add(path);
    const imports = readFileSync(url, "utf8").matchAll(/ from "(\.[^"]+)\.js"/g);
    for (const [, specifier] of imports) visit(new URL(`${specifier}.ts`, url));
  };
  visit(new URL("rpc/engine.ts", source));
  const inLayer = (layer: string) => [...reached].filter((path) => path.startsWith(`${layer}/`));
  expect(inLayer("rpc").sort()).toEqual(
    [
      "actions",
      "after-reply",
      "call-error",
      "compatibility",
      "engine",
      "events",
      "handshake",
      "history",
      "in-flight",
      "inbound",
      "messages",
      "middleware",
      "observation",
      "operations",
      "orphans",
      "outbound",
      "ports",
      "same-json",
      "unchecked-reply",
    ].map((name) => `rpc/${name}.ts`),
  );
  const layers = new Set([...reached].map((path) => path.split("/")[0]));
  expect([...layers].sort()).toEqual([
    "compatibility",
    "json-schema",
    "model",
    "rpc",
    "validation",
    "wire",
  ]);
});
