import {
  call,
  createStation,
  decodeFrame,
  onCall,
  onEvent,
  onSend,
  send,
  submit,
} from "../src/index.js";
import type {
  CallFailure,
  JsonProfile,
  NegotiatedSession,
  ProtocolProfile,
  SendFailure,
  SendPayloadOf,
  Session,
  SessionEvent,
} from "../src/index.js";
import type { ValidationErrorCode, ValidationFailure } from "../src/validation/index.js";
import { openSession } from "../src/rpc/session.js";
import * as root from "../src/index.js";
import * as wire from "../src/wire/index.js";
import { createHistory } from "../src/rpc/history.js";
import { resolveDeadlines, resolveLimits } from "../src/rpc/outbound.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { createEndpointEvents } from "../src/rpc/endpoint-events.js";
import { offer16 } from "./session-peer.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type FailureCode = ValidationErrorCode<"1.6" | "2.0.1" | "2.1">;

declare const json16: Session<"1.6", "json", "station">;
declare const soap16: Session<"1.6", "soap", "station">;
declare const json201: Session<"2.0.1", "json", "station">;
declare const json21: Session<"2.1", "json", "station">;
declare const csms21: Session<"2.1", "json", "csms">;
declare const negotiated: NegotiatedSession;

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
    const version: "1.2" | "1.5" | "1.6" = negotiated.version;
    void version;
    // @ts-expect-error The SOAP version has not been narrowed.
    await call(negotiated, "BootNotification", legacyBoot);
    if (negotiated.version === "1.6") await call(negotiated, "BootNotification", legacyBoot);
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
  // @ts-expect-error An endpoint is a pre-negotiation value.
  await call(createStation({ offers: [offer16] }), "BootNotification", legacyBoot);
  // @ts-expect-error A structural object cannot manufacture a negotiated session.
  await call({ version: "1.6", binding: "json", role: "station" }, "BootNotification", legacyBoot);
  // @ts-expect-error Copying the public metadata cannot copy the session brand.
  await call({ ...json16 }, "BootNotification", legacyBoot);
  // @ts-expect-error Session metadata is immutable.
  json16.role = "station";
  // @ts-expect-error OCPP 2.x has no SOAP binding.
  const invalid: Session<"2.1", "soap", "station"> = json21;
  void invalid;
  // @ts-expect-error A profile is not an offer.
  createStation({ offers: [{ version: "1.6", binding: "json" }] });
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
    const code: FailureCode | undefined = result.error.failure?.code;
    // @ts-expect-error A response that is not an object has no validation failure.
    const always: FailureCode = result.error.failure.code;
    void [message, code, always];
  } else if (result.error.kind === "invalid-payload") {
    const { version, kind, code }: ValidationFailure<"1.2" | "1.5" | "1.6" | "2.0.1" | "2.1"> =
      result.error.failure;
    void [version, kind, code];
  }
  // @ts-expect-error CallFailure has no such kind.
  const unknown: CallFailure = { kind: "not-a-kind", message: "" };
  // @ts-expect-error The kind was renamed invalid-payload.
  const renamed: CallFailure = { kind: "invalid-request", failure: undefined as never };
  // @ts-expect-error The kind was renamed invalid-payload.
  const renamedSend: SendFailure = { kind: "invalid-request", failure: undefined as never };
  void [unknown, renamed, renamedSend];
  // @ts-expect-error An invalid payload says why.
  const unexplained: CallFailure = { kind: "invalid-payload" };
  // @ts-expect-error A SEND has no response.
  const answered: SendFailure = { kind: "invalid-response", message: "" };
  void [unexplained, answered];
}

async function sendResults(
  station: Session<"2.1", "json", "station">,
  stream: SendPayloadOf<"2.1", "NotifyPeriodicEventStream">,
) {
  const result = await send(station, "NotifyPeriodicEventStream", stream);
  if (!result.ok && result.error.kind === "invalid-payload") {
    const code: FailureCode = result.error.failure.code;
    void code;
  }
}

// OCPP 1.2 and 1.5 have JSON sessions, on the binding derived by ADR 0008, and
// SOAP sessions, on the OCA's (#55).
export type Session12 = Expect<Equal<Session<"1.2", "json", "station">["version"], "1.2">>;
export type Session15 = Expect<Equal<Session<"1.5", "json", "csms">["version"], "1.5">>;
export type Session15Role = Expect<Equal<Session<"1.5", "json", "csms">["role"], "csms">>;
export type SessionSoap12 = Expect<Equal<Session<"1.2", "soap", "csms">["binding"], "soap">>;
export type SessionSoap15 = Expect<Equal<Session<"1.5", "soap", "station">["version"], "1.5">>;
export type Negotiated = Expect<
  Equal<NegotiatedSession["version"], "1.2" | "1.5" | "1.6" | "2.0.1" | "2.1">
>;
export type Negotiated12 = Expect<
  Equal<Extract<NegotiatedSession, { version: "1.2" }>["binding"], "json" | "soap">
>;

declare const json12: Session<"1.2", "json", "station">;
declare const json15: Session<"1.5", "json", "csms">;

function legacyOffers() {
  // @ts-expect-error A 1.6 session is not a 1.2 session.
  const session12: Session<"1.2", "json", "station"> = json16;
  // @ts-expect-error A 1.6 session is not a 1.5 session.
  const session15: Session<"1.5", "json", "station"> = json16;
  // @ts-expect-error A 1.2 session is not a 1.5 session.
  const crossed: Session<"1.5", "json", "station"> = json12;
  const profile12: ProtocolProfile = { version: "1.2", binding: "json" };
  const profile15: ProtocolProfile = { version: "1.5", binding: "json" };
  const soap12: ProtocolProfile = { version: "1.2", binding: "soap" };
  const soap15: ProtocolProfile = { version: "1.5", binding: "soap" };
  // @ts-expect-error OCPP 2.0.1 has no SOAP binding.
  const _soap201: ProtocolProfile = { version: "2.0.1", binding: "soap" };
  const jsonProfile12: JsonProfile = { version: "1.2", binding: "json" };
  const jsonProfile15: JsonProfile = { version: "1.5", binding: "json" };
  // @ts-expect-error OCPP 1.2 SOAP is not a JSON profile.
  const soapJson12: JsonProfile = { version: "1.2", binding: "soap" };
  // @ts-expect-error OCPP 1.5 SOAP is not a JSON profile.
  const soapJson15: JsonProfile = { version: "1.5", binding: "soap" };
  const clock = { now: () => 0, date: () => new Date(0) };
  const connection = {
    role: "station",
    binding: "json",
    clock,
    scheduler: { schedule: () => () => {} },
    middleware: [],
    handlers: { maxInFlight: 1, maxOverdue: 1, deadlineMs: null },
    ids: { next: () => "1" },
    limits: resolveLimits(),
    deadlines: resolveDeadlines(),
    history: createHistory<never>(),
    identity: "station",
    transport: { write: async () => {}, subscribe: () => {}, close: () => {} },
    endpoint: {
      events: createEndpointEvents(clock, { next: () => "1" }),
      connectionId: "1",
      initiator: () => "network" as const,
    },
  } as const;
  const offer = offerInternals(offer16);
  openSession({ ...connection, offer });
  const { endpoint: _, ...unconnected } = connection;
  // @ts-expect-error Every session has a connection of its endpoint.
  openSession({ ...unconnected, offer });
  // @ts-expect-error The validator of a 1.6 offer does not open a 1.2 session.
  openSession({ ...connection, offer: { ...offer, version: "1.2" } });
  // @ts-expect-error The validator of a 1.6 offer does not open a 1.5 session.
  openSession({ ...connection, offer: { ...offer, version: "1.5" } });
  return [
    session12,
    session15,
    crossed,
    profile12,
    profile15,
    soap12,
    soap15,
    jsonProfile12,
    jsonProfile15,
    soapJson12,
    soapJson15,
    json15,
  ];
}

void legacyOffers;

void callResults;
void sendResults;

void contract;
