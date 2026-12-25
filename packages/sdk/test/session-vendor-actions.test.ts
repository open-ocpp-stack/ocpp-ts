// The vendor actions of the registry of an offer, on a session: directions,
// payloads, and what the peer has registered itself.
import { describe, expect, it } from "vite-plus/test";
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
  onSend,
  send,
  submit,
} from "../src/index.js";
import type { Binding, Role } from "../src/index.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { defineAction } from "../src/validation/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas21 } from "../src/validation/v21.js";
import { refusedWith } from "./refused-payload.js";
import { offer16, offer21, openPeer, reported, untyped, unwrap } from "./session-peer.js";

const object = (property: string, type: string) => ({
  $schema: "http://json-schema.org/draft-04/schema#",
  type: "object",
  properties: { [property]: { type } },
  required: [property],
  additionalProperties: false,
});
const registration = {
  request: object("at", "string"),
  response: object("ok", "boolean"),
};
/** From the CSMS. */
const ping = defineAction<"VendorPing", { at: string }, { ok: boolean }>({
  ...registration,
  action: "VendorPing",
  routes: [{ sender: "csms", receiver: "station" }],
});
/** From the station. */
const report = defineAction<"VendorReport", { level: number }, { next: string }>({
  action: "VendorReport",
  request: object("level", "integer"),
  response: object("next", "string"),
  routes: [{ sender: "station", receiver: "csms" }],
});

const extensions = { actions: [ping, report] };
const vendor16 = defineOffer({ version: "1.6", binding: "json", schemas: schemas16, extensions });
const vendor21 = defineOffer({ version: "2.1", binding: "json", schemas: schemas21, extensions });
const vendorOffers = { "1.6": offerInternals(vendor16), "2.1": offerInternals(vendor21) };
const bareOffers = { "1.6": offerInternals(offer16), "2.1": offerInternals(offer21) };
type Offered = (typeof vendorOffers)["1.6"];

const at = "2026-01-01T00:00:00Z";
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

const connect16 = () =>
  unwrap(connectMemory(createStation({ offers: [vendor16] }), createCsms({ offers: [vendor16] })));

function peer(
  version: "1.6" | "2.1",
  role: Role,
  offer: unknown = vendorOffers[version],
  binding: Binding = "json",
) {
  const written: unknown[] = [];
  const events: unknown[] = [];
  const write = async (raw: string) => {
    written.push(JSON.parse(raw));
  };
  const options = { offer: offer as Offered, binding: binding as "json" };
  const { session, listener } = openPeer(version as "1.6", role, write, options);
  for (const type of ["handler-error", "invalid-payload", "receive-error"] as const) {
    onEvent(session, type, (event) => {
      events.push(reported(event));
    });
  }
  return {
    session,
    written,
    events,
    call: (action: string, request: unknown) => untyped(call, session, action, request),
    handle: (action: string, handler: () => unknown) => untyped(onCall, session, action, handler),
    receive: async (frame: unknown) => {
      listener.message(JSON.stringify(frame));
      await turn();
    },
  };
}
type Peer = ReturnType<typeof peer>;

async function expectUnsent(session: Peer, action: string) {
  const unsupported = { ok: false, error: { kind: "unsupported-action" } };
  await expect(session.call(action, { at })).resolves.toEqual(unsupported);
  const submitted = untyped(submit, session.session, action, { at }) as ReturnType<typeof submit>;
  await expect(submitted.outcome).resolves.toEqual(unsupported);
  expect([session.written, session.events]).toEqual([[], []]);
}

async function expectUnreceived(session: Peer, action: string, code: string) {
  expect(() => session.handle(action, () => ({ ok: true }))).toThrow(TypeError);
  await session.receive([2, "call-1", action, { at }]);
  expect([session.written, session.events]).toEqual([[[4, "call-1", code, "", {}]], []]);
}

async function expectRefused(session: Peer, action: string, code: string) {
  await expectUnsent(session, action);
  await expectUnreceived(session, action, code);
}

describe("a vendor action", () => {
  it("travels both ways on 1.6", async () => {
    const { station, csms } = connect16();
    const received: unknown[] = [];
    onCall(station, "VendorPing", (request) => {
      received.push(request);
      return { ok: request.at === at };
    });
    onCall(csms, "VendorReport", async ({ level }) => ({ next: String(level + 1) }));
    await expect(call(csms, "VendorPing", { at })).resolves.toEqual({
      ok: true,
      value: { ok: true },
    });
    await expect(submit(station, "VendorReport", { level: 1 }).outcome).resolves.toEqual({
      ok: true,
      value: { next: "2" },
    });
    expect(received).toEqual([{ at }]);
  });

  it("travels both ways on 2.1", async () => {
    const { station, csms } = unwrap(
      connectMemory(createStation({ offers: [vendor21] }), createCsms({ offers: [vendor21] })),
    );
    onCall(station, "VendorPing", (request) => ({ ok: request.at === at }));
    const unregister = onCall(csms, "VendorReport", ({ level }) => ({ next: String(level + 1) }));
    await expect(submit(csms, "VendorPing", { at }).outcome).resolves.toEqual({
      ok: true,
      value: { ok: true },
    });
    await expect(call(station, "VendorReport", { level: 1 })).resolves.toEqual({
      ok: true,
      value: { next: "2" },
    });
    unregister();
    await expect(call(station, "VendorReport", { level: 1 })).resolves.toMatchObject({
      error: { kind: "remote", code: "NotSupported" },
    });
  });

  it("is refused at the peer that has not registered it", async () => {
    const { csms } = unwrap(
      connectMemory(createStation({ offers: [offer16] }), createCsms({ offers: [vendor16] })),
    );
    await expect(call(csms, "VendorPing", { at })).resolves.toMatchObject({
      error: { kind: "remote", code: "NotImplemented" },
    });
  });

  it("is that of the registry of each side", async () => {
    // The same name, the other way and with other payloads.
    const other = defineAction({ ...report, action: "VendorPing" });
    const offer = defineOffer({
      version: "1.6",
      binding: "json",
      schemas: schemas16,
      extensions: { actions: [other] },
    });
    const { station, csms } = unwrap(
      connectMemory(createStation({ offers: [offer] }), createCsms({ offers: [vendor16] })),
    );
    // The station sends what it has registered, which the CSMS refuses, and the reverse.
    const refused = { error: { kind: "remote", code: "NotSupported" } };
    await expect(call(station, "VendorPing", { level: 1 })).resolves.toMatchObject(refused);
    await expect(call(csms, "VendorPing", { at })).resolves.toMatchObject(refused);
    await expect(untyped(call, station, "VendorReport", { level: 1 })).resolves.toEqual({
      ok: false,
      error: { kind: "unsupported-action" },
    });
  });
});

describe.each(["1.6", "2.1"] as const)("a vendor action on %s", (version) => {
  it("is refused in the wrong direction", async () => {
    await expectUnsent(peer(version, "station"), "VendorPing");
    await expectUnreceived(peer(version, "csms"), "VendorPing", "NotSupported");
    await expectUnsent(peer(version, "csms"), "VendorReport");
    await expectUnreceived(peer(version, "station"), "VendorReport", "NotSupported");
  });

  it.each(["station", "csms"] as const)("is refused at a %s without the registry", async (role) => {
    for (const action of ["VendorPing", "VendorReport"]) {
      await expectRefused(peer(version, role, bareOffers[version]), action, "NotImplemented");
    }
  });

  const occurrence =
    version === "1.6" ? "OccurenceConstraintViolation" : "OccurrenceConstraintViolation";
  const requests = [
    [{}, occurrence],
    [{ at: 1 }, "TypeConstraintViolation"],
    [{ at, extra: 1 }, version === "1.6" ? "FormationViolation" : "ProtocolError"],
  ] as const;
  const responses = [
    [{}, occurrence],
    [{ ok: "true" }, "TypeConstraintViolation"],
  ] as const;

  it.each(requests)("refuses the outgoing request %j", async (request, code) => {
    const csms = peer(version, "csms");
    await expect(csms.call("VendorPing", request)).resolves.toMatchObject({
      ok: false,
      error: { kind: "invalid-payload", failure: { action: "VendorPing", kind: "request", code } },
    });
    expect(csms.written).toEqual([]);
  });

  it.each(requests)("refuses the incoming request %j", async (request, code) => {
    const station = peer(version, "station");
    const received: unknown[] = [];
    station.handle("VendorPing", () => received.push(1));
    await station.receive([2, "call-1", "VendorPing", request]);
    expect(received).toEqual([]);
    expect(station.written).toEqual([[4, "call-1", code, "", {}]]);
    expect(station.events).toEqual([
      {
        type: "invalid-payload",
        messageType: 2,
        messageId: "call-1",
        action: "VendorPing",
        ...refusedWith(code),
      },
    ]);
  });

  it.each([...responses, [1, undefined], [null, undefined]] as const)(
    "refuses the outgoing response %j",
    async (response, code) => {
      const station = peer(version, "station");
      station.handle("VendorPing", async () => response);
      await station.receive([2, "call-1", "VendorPing", { at }]);
      expect(station.written).toEqual([[4, "call-1", "InternalError", "", {}]]);
      expect(station.events).toEqual([
        {
          type: "handler-error",
          reason: "response",
          messageId: "call-1",
          action: "VendorPing",
          // Absent for what is no object, which has no code.
          ...(code !== undefined && {
            failure: expect.objectContaining({ version, action: "VendorPing", code }),
          }),
        },
      ]);
    },
  );

  it.each(responses)("refuses the incoming response %j", async (response, code) => {
    const csms = peer(version, "csms");
    const outcome = csms.call("VendorPing", { at });
    expect(csms.written).toEqual([[2, "1", "VendorPing", { at }]]);
    await csms.receive([3, "1", response]);
    await expect(outcome).resolves.toMatchObject({
      ok: false,
      error: {
        kind: "invalid-response",
        failure: { action: "VendorPing", kind: "response", code },
      },
    });
  });

  it("is the one registered when the offer was defined", async () => {
    const action = {
      action: "VendorPing" as string,
      request: object("at", "string"),
      response: object("ok", "boolean"),
      routes: [{ sender: "csms", receiver: "station" }] as {
        sender: Role;
        receiver: Role;
      }[],
    };
    const actions = [action];
    const base =
      version === "1.6" ? { version, schemas: schemas16 } : { version, schemas: schemas21 };
    const offer = offerInternals(
      untyped(defineOffer, { ...base, binding: "json", extensions: { actions } }) as typeof offer16,
    );
    action.routes[0] = { sender: "station", receiver: "csms" };
    action.request.required.length = 0;
    action.response.required.length = 0;
    action.action = "VendorPong";
    actions.push({ ...action, action: "VendorReport" });

    const csms = peer(version, "csms", offer);
    await expect(csms.call("VendorPing", {})).resolves.toMatchObject({
      error: { kind: "invalid-payload" },
    });
    const outcome = csms.call("VendorPing", { at });
    await csms.receive([3, "1", {}]);
    await csms.receive([3, "2", {}]);
    await expect(outcome).resolves.toMatchObject({ error: { kind: "invalid-response" } });
    for (const added of ["VendorPong", "VendorReport"]) {
      await expectRefused(peer(version, "station", offer), added, "NotImplemented");
    }
    await expectUnsent(peer(version, "station", offer), "VendorPing");
    await expectUnreceived(peer(version, "csms", offer), "VendorPing", "NotSupported");
  });
});

describe("a vendor action over SOAP", () => {
  // No endpoint offers SOAP: only `openSession` gives such a session its registry.
  it.each([
    ["station", "VendorPing"],
    ["station", "VendorReport"],
    ["csms", "VendorPing"],
    ["csms", "VendorReport"],
  ] as const)("is refused at a %s: %s", async (role, action) => {
    await expectRefused(peer("1.6", role, vendorOffers["1.6"], "soap"), action, "NotSupported");
  });
});

describe("a vendor action in a SEND", () => {
  it("is neither sent, registered nor received", async () => {
    const station = peer("2.1", "station");
    await expect(untyped(send, station.session, "VendorReport", { level: 1 })).resolves.toEqual({
      ok: false,
      error: { kind: "unsupported-action" },
    });
    expect(station.written).toEqual([]);
    const csms = peer("2.1", "csms");
    expect(() => untyped(onSend, csms.session, "VendorReport", () => {})).toThrow(TypeError);
    const received: unknown[] = [];
    csms.handle("VendorReport", () => received.push(1));
    await csms.receive([6, "send-1", "VendorReport", { level: 1 }]);
    expect([received, csms.written, csms.events]).toEqual([[], [], []]);
  });
});
