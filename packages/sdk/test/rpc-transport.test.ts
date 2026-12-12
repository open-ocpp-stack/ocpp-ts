// The transport SPI (ADR 0019): logical sessions over a channel another package encodes.
import { describe, expect, it } from "vite-plus/test";
import { call, createCsms, createStation, defineOffer, onCall, onEvent } from "../src/index.js";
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
import { createVirtualTime } from "../src/testing/index.js";
import { connectMemory } from "../src/transports/memory.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { accepted, boot, countingIds, offer16 } from "./session-peer.js";

const soap16 = defineOffer({ version: "1.6", binding: "soap", schemas: schemas16 });

/** A channel that writes each message as its JSON, and whose peer the test plays. */
function fakeChannel() {
  const writes: { readonly raw: string; readonly head: MessageHead | undefined }[] = [];
  let listener: ChannelListener | undefined;
  const channel: Channel = {
    encode(message: OutboundMessage) {
      const payload: unknown = "payload" in message ? message.payload : message.details;
      return { ok: true, value: { raw: JSON.stringify(message), payload } };
    },
    write(raw, head) {
      writes.push({ raw, head });
      return Promise.resolve();
    },
    subscribe(given) {
      listener = given;
    },
  };
  return { channel, writes, peer: () => listener! };
}

function open<const R extends "station" | "csms">(
  role: R,
  options: { reason?: LogicalEnd; by?: Initiator } = {},
) {
  const time = createVirtualTime();
  const endpoint = createSoapEndpoint(role, {
    offers: [soap16],
    clock: time.clock,
    scheduler: time.scheduler,
    ids: countingIds(),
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
  const fake = fakeChannel();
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
