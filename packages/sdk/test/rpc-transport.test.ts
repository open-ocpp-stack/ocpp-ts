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
      const value = { raw: JSON.stringify(message), payload };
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
    deadlines?: { responseMs: number };
    meta?: (message: OutboundMessage) => unknown;
  } = {},
) {
  const time = createVirtualTime();
  const endpoint = createSoapEndpoint(role, {
    offers: [soap16],
    clock: time.clock,
    scheduler: time.scheduler,
    ids: countingIds(),
    ...(options.deadlines && { deadlines: options.deadlines }),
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
  const fake = fakeChannel(options.abandon, options.meta);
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
});
