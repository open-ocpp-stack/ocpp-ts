import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vite-plus/test";
import type { Role, SessionEvent } from "../src/index.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { createEngine } from "../src/rpc/engine.js";
import type { Channel, InboundMessage, OutboundMessage } from "../src/rpc/messages.js";
import { systemClock } from "../src/rpc/ports.js";
import { countingIds, offer21, reported } from "./session-peer.js";

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const stream = "NotifyPeriodicEventStream";
const streamed = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "1" }] };
const accepted = { status: "Accepted" };
const soon = { type: "Immediate" };

/** An engine over a channel of another binding: a text is a key, and is no JSON. */
function open(role: Role, options: { readonly write?: () => Promise<void> } = {}) {
  const texts = new Map<string, OutboundMessage>();
  const written: (OutboundMessage | undefined)[] = [];
  let listener!: Parameters<Channel["subscribe"]>[0];
  const channel: Channel = {
    encode(message) {
      const payload = "payload" in message ? message.payload : message.details;
      if (payload === undefined) return { ok: false, error: "nothing to carry" };
      const raw = `<text ${texts.size}>`;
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
    ids: countingIds(),
    clock: systemClock,
  });
  const events: ReturnType<typeof reported>[] = [];
  const off = engine.onEvent((event: SessionEvent) => void events.push(reported(event)));
  return {
    engine,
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
      frame("outgoing", 2, "1"),
      frame("incoming", 3, "other"),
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
    const unregister = engine.register("call", "Reset", handler);
    const incoming = { kind: "call", messageId: "a-1", action: "Reset", payload: soon } as const;
    await receive(incoming);
    unregister();
    await receive(incoming);
    const due = { kind: "error", messageId: "-1", code: "RpcFrameworkError" } as const;
    await receive({ kind: "refused", reason: "invalid-json", message: "no text", due });
    expect(handler.mock.calls).toEqual([[soon]]);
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
      value: { messageId: "1", written: true },
    });
    const message = { kind: "send", messageId: "1", action: stream, payload: streamed } as const;
    expect(station.written).toEqual([message]);
    expect(station.events).toEqual([frame("outgoing", 6, "1")]);

    const csms = open("csms");
    const handler = vi.fn();
    csms.engine.register("send", stream, handler);
    await csms.receive(message);
    expect(handler.mock.calls).toEqual([[streamed]]);
    expect(csms.written).toEqual([]);
  });

  it("writes nothing that cannot be encoded, is invalid or is not for its role", async () => {
    const { engine, written, events } = open("station");
    const failures = [
      [undefined, { kind: "transport", cause: "nothing to carry" }],
      [{}, { kind: "invalid-request", failure: expect.anything() }],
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
    const failure = { ok: false, error: { kind: "transport", cause: new Error("gone") } };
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
      expect(() => engine.register(kind, action, () => accepted)).toThrow(TypeError);
    }
    const unregister = engine.register("call", "Reset", () => ({ status: "Rejected" }));
    expect(() => engine.register("call", "Reset", () => accepted)).toThrow("already registered");
    unregister();
    engine.register("call", "Reset", () => accepted);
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
      "correlation",
      "engine",
      "events",
      "inbound",
      "messages",
      "operations",
      "ports",
    ].map((name) => `rpc/${name}.ts`),
  );
  const layers = new Set([...reached].map((path) => path.split("/")[0]));
  expect([...layers].sort()).toEqual(["json-schema", "model", "rpc", "validation", "wire"]);
});
