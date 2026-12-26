// The transport SPI (ADR 0019): logical sessions over a channel another package encodes.
import { describe, expect, it } from "vite-plus/test";
import {
  call,
  createCsms,
  createStation,
  defineOffer,
  events as streamEvents,
  onCall,
  onEvent,
  submit,
} from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import {
  createSoapEndpoint,
  drainLogicalSession,
  openLogicalSession,
} from "../src/rpc/transport.js";
import type {
  Channel,
  ChannelListener,
  Initiator,
  LogicalEnd,
  MessageEnvelope,
  MessageHead,
  OutboundMessage,
} from "../src/rpc/transport.js";
import { NotTransmittedError } from "../src/rpc/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import { connectMemory } from "../src/transports/memory.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { accepted, boot, countingIds, offer16 } from "./session-peer.js";
import { bindingOffer16 } from "./binding-offer.js";

const soap16 = bindingOffer16();

/** A channel that writes each message as its JSON, and whose peer the test plays. */
function fakeChannel(
  abandon?: (messageId: string) => void,
  meta?: (message: OutboundMessage) => unknown,
  envelope?: () => MessageEnvelope,
) {
  const writes: { readonly raw: string; readonly head: MessageHead | undefined }[] = [];
  const abandoned: string[] = [];
  let listener: ChannelListener | undefined;
  const channel: Channel = {
    abandon(messageId) {
      abandoned.push(messageId);
      abandon?.(messageId);
    },
    encode(message: OutboundMessage) {
      const payload: unknown = "payload" in message ? message.payload : message.details;
      const value = {
        raw: JSON.stringify(message),
        payload,
        ...(envelope && { envelope: envelope() }),
      };
      return { ok: true, value: meta ? { ...value, meta: meta(message) } : value };
    },
    write(raw, head) {
      writes.push({ raw, head });
      return Promise.resolve();
    },
    subscribe(given) {
      listener = given;
    },
  };
  return { channel, writes, abandoned, peer: () => listener! };
}

function open<const R extends "station" | "csms">(
  role: R,
  options: {
    reason?: LogicalEnd;
    by?: Initiator;
    abandon?: (messageId: string) => void;
    /** Runs while the timer of a delay is canceled. */
    disarming?: () => void;
    deadlines?: { responseMs: number };
    meta?: (message: OutboundMessage) => unknown;
    observation?: "metadata" | "raw";
    envelope?: () => MessageEnvelope;
  } = {},
) {
  const time = createVirtualTime();
  const endpoint = createSoapEndpoint(role, {
    offers: [soap16],
    clock: time.clock,
    scheduler: {
      schedule(delayMs, task) {
        const cancel = time.scheduler.schedule(delayMs, task);
        return () => {
          cancel();
          options.disarming?.();
        };
      },
    },
    ids: countingIds(),
    ...(options.deadlines && { deadlines: options.deadlines }),
    ...(options.observation && { observation: options.observation }),
  });
  const events: EndpointEvent[] = [];
  for (const type of [
    "logical-connection-opened",
    "session-opened",
    "session-ended",
    "logical-connection-closed",
  ] as const) {
    onEvent(endpoint, type, (event) => void events.push(event));
  }
  const fake = fakeChannel(options.abandon, options.meta, options.envelope);
  const opened = openLogicalSession(endpoint, role, {
    identity: "CP1",
    channel: fake.channel,
    initiator: () => options.by ?? "peer",
    reason: () => options.reason ?? "closed",
  });
  return { time, endpoint, events, ...fake, ...opened };
}

describe("a SOAP offer and endpoint", () => {
  it("is defined on 1.6 only, and a SOAP endpoint takes SOAP offers only", () => {
    expect(soap16).toMatchObject({ version: "1.6", binding: "soap" });
    for (const version of ["1.2", "1.5", "2.0.1", "2.1"]) {
      expect(() => defineOffer({ version, binding: "soap", schemas: schemas16 } as never)).toThrow(
        TypeError,
      );
    }
    expect(() => createStation({ offers: [soap16] } as never)).toThrow("An endpoint offers JSON");
    expect(() => createCsms({ offers: [soap16] } as never)).toThrow(TypeError);
    expect(() => createSoapEndpoint("csms", { offers: [offer16] } as never)).toThrow(
      "A SOAP endpoint offers SOAP",
    );
    expect(() => createSoapEndpoint("other" as never, { offers: [soap16] })).toThrow(TypeError);
  });

  it("is refused by the JSON transports, and a JSON endpoint by the SPI", () => {
    const station = createSoapEndpoint("station", { offers: [soap16] });
    const csms = createSoapEndpoint("csms", { offers: [soap16] });
    expect(() => connectMemory(station as never, csms as never)).toThrow(
      "Expected an endpoint of JSON offers",
    );
    const json = createCsms({ offers: [offer16] });
    expect(() =>
      openLogicalSession(json as never, "csms" as never, {
        identity: "CP1",
        channel: fakeChannel().channel,
        initiator: () => "peer",
        reason: () => "closed",
      }),
    ).toThrow("Expected an endpoint of SOAP offers");
  });
});

describe("a logical session", () => {
  it("answers a CALL on its channel, naming the message the write carries", async () => {
    const { session, peer, writes, time } = open("csms");
    onCall(session, "BootNotification", () => accepted);
    peer().message({ kind: "call", messageId: "m1", action: "BootNotification", payload: boot });
    await time.advance(0);
    expect(writes).toHaveLength(1);
    expect(writes[0]!.head).toEqual({ kind: "result", messageId: "m1" });
    expect(JSON.parse(writes[0]!.raw)).toMatchObject({ kind: "result", payload: accepted });
  });

  it("sends a CALL whose write names it, and settles it from the channel", async () => {
    const { session, peer, writes, time } = open("station");
    const outcome = call(session, "BootNotification", boot);
    await time.advance(0);
    const head = writes[0]!.head!;
    expect(head.kind).toBe("call");
    expect(JSON.parse(writes[0]!.raw)).toMatchObject({ kind: "call", messageId: head.messageId });
    peer().message({ kind: "result", messageId: head.messageId, payload: accepted });
    expect(await outcome).toEqual({ ok: true, value: accepted });
  });

  it("hands each write the meta of its own encoding: CALL, result and error", async () => {
    const tag = (message: OutboundMessage) => ({ of: `${message.kind}:${message.messageId}` });
    const { session, peer, writes, time } = open("csms", { meta: tag });
    onCall(session, "BootNotification", () => accepted);
    peer().message({ kind: "call", messageId: "m1", action: "BootNotification", payload: boot });
    peer().message({ kind: "call", messageId: "m2", action: "Unknown", payload: {} });
    const outcome = call(session, "Reset", { type: "Soft" });
    await time.advance(0);
    const heads = writes.map(({ head }) => head!);
    expect(heads).toEqual(
      expect.arrayContaining([
        { kind: "result", messageId: "m1", meta: { of: "result:m1" } },
        { kind: "error", messageId: "m2", meta: { of: "error:m2" } },
      ]),
    );
    const sent = heads.find(({ kind }) => kind === "call")!;
    expect(sent.meta).toEqual({ of: `call:${sent.messageId}` });
    peer().message({ kind: "result", messageId: sent.messageId, payload: { status: "Accepted" } });
    expect(await outcome).toEqual({ ok: true, value: { status: "Accepted" } });
  });

  it("drains what it has in flight before its transport closes it", async () => {
    const { session, peer, writes, time } = open("csms");
    let answer!: (value: typeof accepted) => void;
    onCall(session, "BootNotification", () => new Promise((resolve) => (answer = resolve)));
    peer().message({ kind: "call", messageId: "m1", action: "BootNotification", payload: boot });
    let drained = false;
    const drain = drainLogicalSession(session).then(() => (drained = true));
    await time.advance(0);
    expect(drained).toBe(false);
    answer(accepted);
    await drain;
    expect(writes.map(({ head }) => head)).toEqual([{ kind: "result", messageId: "m1" }]);
  });

  it("is streamed by events(), as the session of any binding is", async () => {
    const endpoint = createSoapEndpoint("csms", { offers: [soap16] });
    const stream = streamEvents(endpoint, {
      buffer: 8,
      types: ["logical-connection-opened", "logical-connection-closed"],
    });
    const fake = fakeChannel();
    const { connectionId } = openLogicalSession(endpoint, "csms", {
      identity: "CP1",
      channel: fake.channel,
      initiator: () => "peer",
      reason: () => "expired",
    });
    fake.peer().closed();
    const first = await stream.next();
    const second = await stream.next();
    await stream.return();
    expect(first.value).toMatchObject({ type: "logical-connection-opened", connectionId });
    expect(second.value).toMatchObject({
      type: "logical-connection-closed",
      connectionId,
      reason: "expired",
    });
  });

  it("is told as a logical connection, around its session", async () => {
    const { events, peer, connectionId, time } = open("csms", { reason: "expired", by: "local" });
    peer().closed();
    await time.advance(0);
    const told = events.map((event) => event.type);
    expect(told[0]).toBe("logical-connection-opened");
    expect(told.at(-1)).toBe("logical-connection-closed");
    expect(told).toEqual([
      "logical-connection-opened",
      "session-opened",
      "session-ended",
      "logical-connection-closed",
    ]);
    expect(events.at(-1)).toMatchObject({
      connectionId,
      identity: "CP1",
      initiator: "local",
      reason: "expired",
    });
    expect(events[0]).toMatchObject({ connectionId, identity: "CP1" });
  });
});

describe("the exchange of a CALL", () => {
  /** A station whose first CALL is in flight on the channel. */
  async function inFlight(options: Parameters<typeof open>[1] = {}) {
    const opened = open("station", options);
    const first = call(opened.session, "BootNotification", boot);
    await opened.time.advance(0);
    return { ...opened, first, id: opened.writes[0]!.head!.messageId };
  }

  it("lost after its write leaves the outcome unknown, and lets the next CALL go", async () => {
    const { session, peer, writes, first, id, time, abandoned } = await inFlight();
    const second = call(session, "Heartbeat", {});
    await time.advance(0);
    expect(writes).toHaveLength(1);
    const cause = new Error("reset");
    peer().lost(id, cause);
    expect(await first).toEqual({
      ok: false,
      error: { kind: "outcome-unknown", reason: "transport", cause },
    });
    await time.advance(0);
    expect(writes.map(({ head }) => head?.kind)).toEqual(["call", "call"]);
    // It ended without its reply: the channel is told, as of any such CALL.
    expect(abandoned).toEqual([id]);
    peer().message({
      kind: "result",
      messageId: writes[1]!.head!.messageId,
      payload: {
        currentTime: "2026-12-12T00:00:00Z",
      },
    });
    expect((await second).ok).toBe(true);
  });

  it("lost before any part of it left fails as not transmitted", async () => {
    const { peer, first, id } = await inFlight();
    const cause = new NotTransmittedError("refused callback");
    peer().lost(id, cause);
    expect(await first).toEqual({ ok: false, error: { kind: "transport", cause } });
  });

  it("is not lost for another id, nor after the end", async () => {
    const { peer, first, id, abandoned } = await inFlight();
    peer().lost("other", new Error("reset"));
    peer().message({ kind: "result", messageId: id, payload: accepted });
    expect(await first).toEqual({ ok: true, value: accepted });
    // A CALL that had its reply is never abandoned.
    expect(abandoned).toEqual([]);
    peer().closed();
    expect(() => peer().lost(id, new Error("late"))).not.toThrow();
  });

  it("is abandoned once canceled, and frees its place once the channel loses it", async () => {
    const { session, peer, writes, time, abandoned } = open("station", {
      abandon: () => {
        throw new Error("ignored");
      },
    });
    const controller = new AbortController();
    const first = call(session, "BootNotification", boot, { signal: controller.signal });
    await time.advance(0);
    const id = writes[0]!.head!.messageId;
    const second = call(session, "Heartbeat", {});
    controller.abort("enough");
    expect((await first).ok).toBe(false);
    expect(abandoned).toEqual([id]);
    await time.advance(0);
    // Canceled, it keeps its place until its exchange is lost.
    expect(writes).toHaveLength(1);
    peer().lost(id, new Error("aborted"));
    await time.advance(0);
    expect(writes).toHaveLength(2);
    void second;
  });

  it("is abandoned at its response deadline", async () => {
    const { first, id, time, abandoned } = await inFlight({ deadlines: { responseMs: 1_000 } });
    await time.advance(1_000);
    expect(await first).toEqual({
      ok: false,
      error: { kind: "outcome-unknown", reason: "response-deadline" },
    });
    expect(abandoned).toEqual([id]);
  });

  // #440: the end of the session came first when the channel closed within `abandon`.
  describe.each(["abandon", "disarming"] as const)("closed by its transport in %s", (step) => {
    it.each(["canceled", "response-deadline"] as const)(
      "is told once, before the end of the session: %s",
      async (reason) => {
        let close = () => {};
        const opened = open("station", {
          deadlines: { responseMs: 1_000 },
          [step]: () => close(),
        });
        const { session, endpoint, peer, writes, time } = opened;
        const told: string[] = [];
        for (const type of ["unanswered-call", "session-ended", "late-response"] as const) {
          onEvent(endpoint, type, (event) => {
            if (event.type !== "unanswered-call") return void told.push(event.type);
            told.push(`${event.messageId} ${event.sent} ${event.reason}`);
          });
        }
        const operations = [1, 2, 3].map(() => submit(session, "Heartbeat", {}));
        const [first, second, third] = operations.map(({ messageId }) => messageId);
        await time.advance(0);
        close = () => peer().closed("cut");
        if (reason === "canceled") operations[0]!.cancel();
        else await time.advance(1_000);
        expect(told).toEqual([
          `${first} unknown ${reason}`,
          `${second} no closed`,
          `${third} no closed`,
          "session-ended",
        ]);
        await expect(operations[0]!.outcome).resolves.toMatchObject({ error: { reason } });
        expect(writes).toHaveLength(1);
        peer().message({ kind: "result", messageId: first!, payload: {} });
        await time.advance(60_000);
        expect(told).toHaveLength(4);
      },
    );
  });

  it("lost within abandon is told once, and lets the next CALL go before its late reply", async () => {
    let lose: (messageId: string) => void = () => {};
    const { session, endpoint, peer, writes, time } = open("station", {
      abandon: (messageId) => lose(messageId),
    });
    lose = (messageId) => peer().lost(messageId, new Error("released"));
    const told: string[] = [];
    for (const type of ["unanswered-call", "late-response"] as const) {
      onEvent(endpoint, type, ({ type, messageId }) => void told.push(`${type} ${messageId}`));
    }
    const first = submit(session, "Heartbeat", {});
    const second = submit(session, "Heartbeat", {});
    await time.advance(0);
    first.cancel();
    await time.advance(0);
    expect(writes.map(({ head }) => head?.messageId)).toEqual([first.messageId, second.messageId]);
    const payload = { currentTime: "2026-12-12T00:00:00Z" };
    peer().message({ kind: "result", messageId: first.messageId, payload });
    peer().message({ kind: "result", messageId: second.messageId, payload });
    await expect(second.outcome).resolves.toEqual({ ok: true, value: payload });
    expect(told).toEqual([
      `unanswered-call ${first.messageId}`,
      `late-response ${first.messageId}`,
    ]);
  });
});

describe("the envelope that a channel gives", () => {
  const cycle: Record<string, unknown> = {};
  cycle["self"] = cycle;
  class Payload {
    readonly own = 1;
  }

  /** The events of an exchange each way, whose envelopes are all `envelope`. */
  async function exchanged(envelope: MessageEnvelope, observation: "metadata" | "raw" = "raw") {
    const { session, endpoint, peer, writes, time } = open("station", {
      observation,
      envelope: () => envelope,
    });
    const seen: EndpointEvent[] = [];
    onEvent(endpoint, "message-observed", (event) => void seen.push(event));
    onCall(session, "Reset", () => ({ status: "Accepted" }));
    const reset = { kind: "call", messageId: "m1", action: "Reset" } as const;
    peer().message({ ...reset, payload: { type: "Soft" }, raw: "request", envelope });
    await time.advance(0);
    expect(writes.at(-1)?.head).toEqual({ kind: "result", messageId: "m1" });
    const outcome = call(session, "BootNotification", boot);
    await time.advance(0);
    const { messageId } = writes.at(-1)!.head!;
    peer().message({ kind: "result", messageId, payload: accepted, raw: "response", envelope });
    // The protocol goes on, whatever the envelope holds.
    await expect(outcome).resolves.toEqual({ ok: true, value: accepted });
    expect(seen).toHaveLength(4);
    return seen;
  }

  it.each<[string, unknown]>([
    ["a function", () => {}],
    ["a typed array", new Uint8Array(1)],
    ["a bigint", { value: 1n }],
    ["a Map", new Map()],
    ["a number that is not finite", [Number.NaN]],
    ["an instance of a class", new Payload()],
    ["a hole", Array.from({ length: 1 })],
    ["a cycle", cycle],
    [
      "a getter that throws",
      {
        get value() {
          throw new Error("getter");
        },
      },
    ],
  ])("changes nothing with %s in its payload, which is left out", async (_, payload) => {
    const addressing = { messageId: "urn:a", relatesTo: "urn:b" };
    for (const event of await exchanged({ addressing, payload })) {
      expect(event).toMatchObject({
        addressing,
        raw: expect.any(String),
        verdict: { kind: "valid" },
      });
      expect(event).not.toHaveProperty("payload");
    }
  });

  it("changes nothing with ids that are no strings, or that throw", async () => {
    const payload = { value: [null, true, 1, "a", { left: undefined }] };
    const copy = { value: [null, true, 1, "a", {}] };
    const wrong = { messageId: 5, relatesTo: "urn:b" } as never;
    for (const event of await exchanged({ addressing: wrong, payload })) {
      expect(event).toMatchObject({ addressing: { relatesTo: "urn:b" }, payload: copy });
      expect(event).not.toHaveProperty("addressing.messageId");
    }
    const throwing = {
      payload,
      get addressing(): never {
        throw new Error("getter");
      },
    };
    for (const event of await exchanged(throwing)) {
      expect(event).toMatchObject({ payload: copy });
      expect(event).not.toHaveProperty("addressing");
    }
  });

  it("gives no payload to the metadata, which does not read it", async () => {
    const envelope = {
      addressing: { messageId: "urn:a" },
      get payload(): never {
        throw new Error("read");
      },
    };
    for (const event of await exchanged(envelope, "metadata")) {
      expect(event).toMatchObject({ addressing: { messageId: "urn:a" } });
    }
  });
});
