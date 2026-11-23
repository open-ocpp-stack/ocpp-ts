import {
  call,
  connectMemory,
  decodeFrame,
  onCall,
  onEvent,
  onSend,
  send,
  submit,
} from "../src/index.js";
import type {
  CallFailure,
  EndpointConfig,
  JsonProfile,
  NegotiatedSession,
  ProtocolProfile,
  Role,
  Session,
  SessionEvent,
} from "../src/index.js";
import { bindSession } from "../src/rpc/session.js";
import * as root from "../src/index.js";
import * as wire from "../src/wire/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

declare const json16: Session<"1.6", "json", "station">;
declare const soap16: Session<"1.6", "soap", "station">;
declare const json201: Session<"2.0.1", "json", "station">;
declare const json21: Session<"2.1", "json", "station">;
declare const csms21: Session<"2.1", "json", "csms">;
declare const negotiated: NegotiatedSession;
declare const config: EndpointConfig;

const legacyBoot = { chargePointVendor: "Example", chargePointModel: "A" };
const modernBoot = {
  chargingStation: { model: "A", vendorName: "Example" },
  reason: "PowerUp",
} as const;
const stream = {
  id: 0,
  pending: 0,
  basetime: "2026-01-01T00:00:00Z",
  data: [{ t: 0, v: "1" }],
} as const;

async function contract() {
  await call(json16, "BootNotification", legacyBoot);
  await call(soap16, "BootNotification", legacyBoot);
  await submit(json201, "BootNotification", modernBoot).outcome;
  await call(json21, "BootNotification", modernBoot);
  await call(csms21, "Reset", { type: "ImmediateAndResume" });
  await send(json21, "NotifyPeriodicEventStream", stream);
  onCall(json16, "Reset", (request) => ({
    status: request.type === "Soft" ? "Accepted" : "Rejected",
  }));
  onSend(csms21, "NotifyPeriodicEventStream", (request) => {
    void request.data[0]?.v.toUpperCase();
  });
  onEvent(json21, "frame", (event) => {
    if (event.type === "frame") void event.direction;
  });
  const decoded = decodeFrame('[2,"id","BootNotification",{}]', { version: "1.6" });
  if (decoded.ok && decoded.frame[0] === 2) void decoded.frame[2].toLowerCase();
  const messageType: Extract<SessionEvent, { type: "frame" }>["messageType"] = 6;
  const messageTypes: 2 | 3 | 4 | 5 | 6 = messageType;
  void messageTypes;
  onEvent(csms21, "invalid-payload", (event) => {
    const action: string = event.action;
    const messageId: string = event.messageId;
    const refusedType: 2 | 6 = event.messageType;
    void [action, messageId, refusedType];
    // @ts-expect-error An invalid-payload event carries no payload.
    void event.payload;
  });
  // @ts-expect-error Only a CALL (2) or a SEND (6) is refused for its payload.
  const refusedResult: Extract<SessionEvent, { type: "invalid-payload" }>["messageType"] = 3;
  void refusedResult;

  if (negotiated.version === "2.1" && negotiated.role === "station") {
    await call(negotiated, "BootNotification", modernBoot);
    await send(negotiated, "NotifyPeriodicEventStream", stream);
  }
  if (negotiated.binding === "soap" && negotiated.role === "station") {
    const version: "1.6" = negotiated.version;
    void version;
    await call(negotiated, "BootNotification", legacyBoot);
  }

  // @ts-expect-error inspectWire was removed in favour of decodeFrame.
  void root.inspectWire;
  // @ts-expect-error inspectWire was removed from the wire entry point too.
  void wire.inspectWire;
  // @ts-expect-error The M0 inspection result was removed with inspectWire.
  void (undefined as unknown as wire.WireInspection);
  // @ts-expect-error The M0 envelope type was removed with inspectWire.
  void (undefined as unknown as wire.Frame);
  // @ts-expect-error SessionEvent message types are the OCPP-J message type numbers.
  const unknownType: Extract<SessionEvent, { type: "frame" }>["messageType"] = 7;
  void unknownType;
  // @ts-expect-error The version and role have not been narrowed.
  await call(negotiated, "BootNotification", legacyBoot);
  // @ts-expect-error Endpoint configuration is a pre-negotiation value.
  await call(config, "BootNotification", legacyBoot);
  // @ts-expect-error A structural object cannot manufacture a negotiated session.
  await call({ version: "1.6", binding: "json", role: "station" }, "BootNotification", legacyBoot);
  // @ts-expect-error Copying the public metadata cannot copy the session identity.
  await call({ ...json16 }, "BootNotification", legacyBoot);
  // @ts-expect-error The two in-memory peers must select the same profile.
  connectMemory({ version: "1.6", binding: "json" }, { version: "2.1", binding: "json" });
  // @ts-expect-error Session metadata is immutable.
  json16.role = "station";
  // @ts-expect-error OCPP 2.x has no SOAP binding.
  const invalid: Session<"2.1", "soap", "station"> = json21;
  void invalid;
  // @ts-expect-error OCPP 2.x has no SOAP binding in offered profiles.
  connectMemory({ version: "2.1", binding: "soap" }, { version: "2.1", binding: "soap" });
  // @ts-expect-error SOAP has a compile-time contract in M0.
  connectMemory({ version: "1.6", binding: "soap" }, { version: "1.6", binding: "soap" });
  // @ts-expect-error A 2.x payload cannot be submitted on OCPP 1.6.
  await call(json16, "BootNotification", modernBoot);
  // @ts-expect-error A legacy payload cannot be submitted on OCPP 2.0.1.
  await call(json201, "BootNotification", legacyBoot);
  // @ts-expect-error Reset is a CSMS-initiated CALL.
  await call(json21, "Reset", { type: "Immediate" });
  // @ts-expect-error A station cannot register its own outgoing BootNotification.
  onCall(json16, "BootNotification", () => ({ status: "Accepted", currentTime: "", interval: 0 }));
  // @ts-expect-error An incoming handler must return the matching response.
  onCall(json16, "Reset", () => ({ status: "Pending" }));
  // @ts-expect-error OCPP 1.6 has no SEND message.
  await send(json16, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error OCPP 2.0.1 has no SEND message.
  await send(json201, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error Only the station may send NotifyPeriodicEventStream.
  await send(csms21, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error BootNotification is a CALL.
  await send(json21, "BootNotification", modernBoot);
  // @ts-expect-error NotifyPeriodicEventStream is a SEND.
  await call(json21, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error A SEND handler has no response.
  onSend(csms21, "NotifyPeriodicEventStream", async () => ({ status: "Accepted" }));
}

async function callResults() {
  const result = await call(json16, "BootNotification", legacyBoot);
  if (result.ok) {
    // @ts-expect-error A successful CALLRESULT payload is always an object.
    const value: typeof result.value = null;
    void value;
  } else if (result.error.kind === "invalid-response") {
    const message: string = result.error.message;
    void message;
  }
  // @ts-expect-error CallFailure has no such kind.
  const unknown: CallFailure = { kind: "invalid-payload", message: "" };
  void unknown;
}

// OCPP 1.2 and 1.5 have payload types and schemas, but no session.
export type Session12 = Expect<Equal<Session<"1.2", "json", "station">, never>>;
export type Session15 = Expect<Equal<Session<"1.5", "json", "csms">, never>>;
export type SessionSoap = Expect<Equal<Session<"1.2" | "1.5", "soap", Role>, never>>;
export type Negotiated = Expect<Equal<NegotiatedSession["version"], "1.6" | "2.0.1" | "2.1">>;

function legacyOffers() {
  const nothing = () => {};
  // @ts-expect-error There is no OCPP 1.2 JSON session.
  const session12: Session<"1.2", "json", "station"> = json16;
  // @ts-expect-error There is no OCPP 1.5 JSON session.
  const session15: Session<"1.5", "json", "station"> = json16;
  // @ts-expect-error OCPP 1.2 JSON is not an offered profile.
  const profile12: ProtocolProfile = { version: "1.2", binding: "json" };
  // @ts-expect-error OCPP 1.5 JSON is not an offered profile.
  const profile15: ProtocolProfile = { version: "1.5", binding: "json" };
  // @ts-expect-error OCPP 1.2 SOAP is not an offered profile.
  const soap12: ProtocolProfile = { version: "1.2", binding: "soap" };
  // @ts-expect-error OCPP 1.5 SOAP is not an offered profile.
  const soap15: ProtocolProfile = { version: "1.5", binding: "soap" };
  // @ts-expect-error OCPP 1.2 is not a JSON profile.
  const json12: JsonProfile = { version: "1.2", binding: "json" };
  // @ts-expect-error OCPP 1.5 is not a JSON profile.
  const json15: JsonProfile = { version: "1.5", binding: "json" };
  const station12: EndpointConfig = {
    role: "station",
    // @ts-expect-error An endpoint cannot offer OCPP 1.2 JSON.
    offers: [{ version: "1.2", binding: "json" }],
  };
  const station15: EndpointConfig = {
    role: "station",
    // @ts-expect-error An endpoint cannot offer OCPP 1.5 SOAP, even after a supported profile.
    offers: [
      { version: "1.6", binding: "json" },
      { version: "1.5", binding: "soap" },
    ],
  };
  // @ts-expect-error The in-memory transport has no OCPP 1.2 session.
  connectMemory({ version: "1.2", binding: "json" }, { version: "1.2", binding: "json" });
  // @ts-expect-error The in-memory transport has no OCPP 1.5 session.
  connectMemory({ version: "1.5", binding: "json" }, { version: "1.5", binding: "json" });
  // @ts-expect-error No session can be bound on OCPP 1.2.
  bindSession("1.2", "station", nothing, nothing);
  // @ts-expect-error No session can be bound on OCPP 1.5.
  bindSession("1.5", "csms", nothing, nothing);
  return [
    session12,
    session15,
    profile12,
    profile15,
    soap12,
    soap15,
    json12,
    json15,
    station12,
    station15,
  ];
}

void legacyOffers;

void callResults;

void contract;
