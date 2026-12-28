// The actions and payloads that each session takes. Positive and negative type
// tests, over every version, binding and role.
import { call, onCall, onSend, send, submit } from "../src/index.js";
import type {
  ActionName,
  Binding,
  BindingFor,
  CallAction,
  CallFailure,
  Endpoint,
  HandlerContext,
  NegotiatedSession,
  Offer,
  Operation,
  ProtocolProfile,
  CallError,
  RequestOf,
  Result,
  Role,
  RpcErrorCode,
  SendAction,
  SendFailure,
  SendPayloadOf,
  Session,
  SessionOf,
  WriteReceipt,
} from "../src/index.js";
import type { NoReply, UncheckedReply } from "../src/rpc/testing.js";
import type { CallRequest, CallResponse, SendPayload, SentAction } from "../src/rpc/actions.js";
import type * as v12 from "../src/model/v12.js";
import type * as v15 from "../src/model/v15.js";
import type * as v16 from "../src/model/v16.js";
import type * as v201 from "../src/model/v201.js";
import type * as v21 from "../src/model/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type SessionVersion = ProtocolProfile["version"];

// One check per profile and role, each with its name in the error.
interface Station<V extends SessionVersion, B extends BindingFor<V>> {
  readonly session: Session<V, B, "station">;
  readonly calls: Exclude<CallAction<V, "station", B>, NotToPeer>;
  readonly handles: Exclude<CallAction<V, "csms", B>, NotToPeer>;
}
interface Csms<V extends SessionVersion, B extends BindingFor<V>> {
  readonly session: Session<V, B, "csms">;
  readonly calls: Exclude<CallAction<V, "csms", B>, NotToPeer>;
  readonly handles: Exclude<CallAction<V, "station", B>, NotToPeer>;
}
/** From the CSMS to a Local Controller only, in 2.0.1 and 2.1. */
type NotToPeer = "PublishFirmware" | "UnpublishFirmware";
interface Profiles {
  readonly station16J: Station<"1.6", "json">;
  readonly station16S: Station<"1.6", "soap">;
  readonly station201J: Station<"2.0.1", "json">;
  readonly station21J: Station<"2.1", "json">;
  readonly csms16J: Csms<"1.6", "json">;
  readonly csms16S: Csms<"1.6", "soap">;
  readonly csms201J: Csms<"2.0.1", "json">;
  readonly csms21J: Csms<"2.1", "json">;
}
type Name = keyof Profiles;

// What an operation takes: every action name of every version is tried.
type Tried = ActionName<SessionVersion>;
type Taken<Operation, S> = {
  [A in Tried]: Operation extends (session: S, action: A, payload: never) => unknown ? A : never;
}[Tried];

export type Called = Expect<
  Equal<
    { [N in Name]: Taken<typeof call, Profiles[N]["session"]> },
    { [N in Name]: Profiles[N]["calls"] }
  >
>;
export type Submitted = Expect<
  Equal<
    { [N in Name]: Taken<typeof submit, Profiles[N]["session"]> },
    { [N in Name]: Profiles[N]["calls"] }
  >
>;
export type Handled = Expect<
  Equal<
    { [N in Name]: Taken<typeof onCall, Profiles[N]["session"]> },
    { [N in Name]: Profiles[N]["handles"] }
  >
>;
type On<N extends Name, T> = { [Each in Name]: Each extends N ? T : never };
export type Sent = Expect<
  Equal<
    { [N in Name]: Taken<typeof send, Profiles[N]["session"]> },
    On<"station21J", SendAction<"2.1", "station">>
  >
>;
export type SendsHandled = Expect<
  Equal<
    { [N in Name]: Taken<typeof onSend, Profiles[N]["session"]> },
    On<"csms21J", SendAction<"2.1", "station">>
  >
>;
export type NoSendFromCsms = Expect<
  Equal<SentAction<SessionVersion, Binding, "csms", "SEND">, never>
>;
export type NoSendBefore21 = Expect<
  Equal<SentAction<"1.6" | "2.0.1", Binding, Role, "SEND">, never>
>;
// The routes left out are the only ones, and none of the sets is empty.
export type LeftOut = Expect<
  Equal<Exclude<CallAction<"2.1", "csms">, SentAction<"2.1", "json", "csms", "CALL">>, NotToPeer>
>;
export type LeftOut201 = Expect<
  Equal<
    Exclude<CallAction<"2.0.1", "csms">, SentAction<"2.0.1", "json", "csms", "CALL">>,
    NotToPeer
  >
>;
export type NoneEmpty = Expect<
  Equal<
    { [N in Name]: [Profiles[N]["calls" | "handles"]] extends [never] ? "empty" : "some" },
    { [N in Name]: "some" }
  >
>;

// The 11 JSON-only actions of OCPP 1.6: 4 from the station, 7 from the CSMS.
type FromStation = CallAction<"1.6", "station", "json">;
type FromCsms = CallAction<"1.6", "csms", "json">;
type Whitepaper4 = Exclude<FromStation, ActionName<"1.6", "soap">>;
type Whitepaper7 = Exclude<FromCsms, ActionName<"1.6", "soap">>;
export type FourFromStation = Expect<
  Equal<
    Whitepaper4,
    | "LogStatusNotification"
    | "SecurityEventNotification"
    | "SignCertificate"
    | "SignedFirmwareStatusNotification"
  >
>;
export type SevenFromCsms = Expect<
  Equal<
    Whitepaper7,
    | "CertificateSigned"
    | "DeleteCertificate"
    | "ExtendedTriggerMessage"
    | "GetInstalledCertificateIds"
    | "GetLog"
    | "InstallCertificate"
    | "SignedUpdateFirmware"
  >
>;
type Whitepaper = Whitepaper4 | Whitepaper7;
type Of<N extends Name, Op> = Extract<Taken<Op, Profiles[N]["session"]>, Whitepaper>;
export type WhitepaperActions = Expect<
  Equal<
    {
      [N in "station16J" | "csms16J" | "station16S" | "csms16S"]: [
        Of<N, typeof call>,
        Of<N, typeof onCall>,
      ];
    },
    {
      station16J: [Whitepaper4, Whitepaper7];
      csms16J: [Whitepaper7, Whitepaper4];
      station16S: [never, never];
      csms16S: [never, never];
    }
  >
>;

// The payloads are those of the version of the session.
declare const station16J: Session<"1.6", "json", "station">;
declare const station16S: Session<"1.6", "soap", "station">;
declare const station201J: Session<"2.0.1", "json", "station">;
declare const station21J: Session<"2.1", "json", "station">;
declare const csms16J: Session<"1.6", "json", "csms">;
declare const csms16S: Session<"1.6", "soap", "csms">;
declare const csms201J: Session<"2.0.1", "json", "csms">;
declare const csms21J: Session<"2.1", "json", "csms">;

// The payloads of every action, per version.
type Payloads = {
  readonly "1.2": [v12.CallRequests, v12.CallResponses];
  readonly "1.5": [v15.CallRequests, v15.CallResponses];
  readonly "1.6": [v16.CallRequests, v16.CallResponses];
  readonly "2.0.1": [v201.CallRequests, v201.CallResponses];
  readonly "2.1": [v21.CallRequests, v21.CallResponses];
};
export type EveryPayload = Expect<
  Equal<
    {
      [V in SessionVersion]: [
        { [A in keyof Payloads[V][0]]: CallRequest<V, A> },
        { [A in keyof Payloads[V][1]]: CallResponse<V, A> },
      ];
    },
    {
      [V in SessionVersion]: [
        { [A in keyof Payloads[V][0]]: Payloads[V][0][A] },
        { [A in keyof Payloads[V][1]]: Payloads[V][1][A] },
      ];
    }
  >
>;
export type StreamPayload = Expect<
  Equal<
    SendPayload<"2.1", "NotifyPeriodicEventStream">,
    SendPayloadOf<"2.1", "NotifyPeriodicEventStream">
  >
>;
export type UnionOfActions = Expect<
  Equal<
    [CallRequest<"1.6", "Reset" | "GetLog">, CallResponse<"1.6", "Reset" | "GetLog">],
    [never, never]
  >
>;

// The operations have those payloads.
type Outcome<T> = Promise<Result<T, CallFailure>>;
type HandlerOf<S extends NegotiatedSession, A extends string, Req, Res> = (
  request: Req,
  context: HandlerContext<S, A>,
) =>
  | Res
  | CallError<RpcErrorCode<S["version"]>>
  | UncheckedReply
  | NoReply
  | Promise<Res | CallError<RpcErrorCode<S["version"]>> | UncheckedReply | NoReply>;
export type OperationTypes = [
  Expect<Equal<Parameters<typeof call<typeof station16J, "Authorize">>[2], v16.AuthorizeRequest>>,
  Expect<
    Equal<ReturnType<typeof call<typeof station16J, "Authorize">>, Outcome<v16.AuthorizeResponse>>
  >,
  Expect<
    Equal<
      Parameters<typeof submit<typeof station16S, "StartTransaction">>[2],
      v16.StartTransactionRequest
    >
  >,
  Expect<
    Equal<
      ReturnType<typeof submit<typeof station16S, "StartTransaction">>,
      Operation<v16.StartTransactionResponse>
    >
  >,
  Expect<
    Equal<
      Parameters<typeof onCall<typeof csms16J, "SignCertificate">>[2],
      HandlerOf<
        typeof csms16J,
        "SignCertificate",
        v16.SignCertificateRequest,
        v16.SignCertificateResponse
      >
    >
  >,
  Expect<
    Equal<
      Parameters<typeof call<typeof csms201J, "SetChargingProfile">>[2],
      v201.SetChargingProfileRequest
    >
  >,
  Expect<
    Equal<
      ReturnType<typeof call<typeof csms201J, "GetVariables">>,
      Outcome<v201.GetVariablesResponse>
    >
  >,
  Expect<
    Equal<
      Parameters<typeof onCall<typeof station201J, "Reset">>[2],
      HandlerOf<typeof station201J, "Reset", v201.ResetRequest, v201.ResetResponse>
    >
  >,
  Expect<
    Equal<
      Parameters<typeof call<typeof csms21J, "SetChargingProfile">>[2],
      v21.SetChargingProfileRequest
    >
  >,
  Expect<
    Equal<
      ReturnType<typeof submit<typeof csms21J, "GetVariables">>,
      Operation<v21.GetVariablesResponse>
    >
  >,
  Expect<
    Equal<
      Parameters<typeof onCall<typeof csms21J, "TransactionEvent">>[2],
      HandlerOf<
        typeof csms21J,
        "TransactionEvent",
        v21.TransactionEventRequest,
        v21.TransactionEventResponse
      >
    >
  >,
  Expect<
    Equal<
      ReturnType<typeof send<"NotifyPeriodicEventStream">>,
      Promise<Result<WriteReceipt, SendFailure>>
    >
  >,
];
// The 2.x versions differ where their schemas do.
export type ProfilesDiffer = [
  Expect<Equal<Equal<v201.SetChargingProfileRequest, v21.SetChargingProfileRequest>, false>>,
  Expect<Equal<Equal<v201.ResetRequest, v21.ResetRequest>, false>>,
  Expect<Equal<Equal<v201.TransactionEventRequest, v21.TransactionEventRequest>, false>>,
];

const stream: SendPayloadOf<"2.1", "NotifyPeriodicEventStream"> = {
  id: 0,
  pending: 0,
  basetime: "2026-01-01T00:00:00Z",
  data: [{ t: 0, v: "1" }],
};
const boot16 = { chargePointVendor: "Example", chargePointModel: "A" };
const boot2 = {
  chargingStation: { model: "A", vendorName: "Example" },
  reason: "PowerUp",
} as const;

async function calls() {
  const started = await call(station16J, "StartTransaction", {
    connectorId: 1,
    idTag: "tag",
    meterStart: 0,
    timestamp: "2026-01-01T00:00:00Z",
  });
  if (started.ok) {
    const transactionId: number = started.value.transactionId;
    // @ts-expect-error The response is that of StartTransaction.
    void started.value.currentTime;
    void transactionId;
  }
  await call(station16J, "SignCertificate", { csr: "csr" });
  await submit(csms16J, "ExtendedTriggerMessage", { requestedMessage: "Heartbeat" }).outcome;
  // @ts-expect-error SOAP has no Security Whitepaper action, from the station.
  await call(station16S, "SignCertificate", { csr: "csr" });
  // @ts-expect-error SOAP has no Security Whitepaper action, from the CSMS.
  submit(csms16S, "ExtendedTriggerMessage", { requestedMessage: "Heartbeat" });
  // @ts-expect-error The direction of a Security Whitepaper action holds on JSON.
  await call(csms16J, "SignCertificate", { csr: "csr" });
  await call(station201J, "BootNotification", boot2);
  await call(station21J, "Heartbeat", {});
  // @ts-expect-error OCPP 2.0.1 has no RemoteStartTransaction.
  await call(csms201J, "RemoteStartTransaction", { idTag: "tag" });
  // @ts-expect-error OCPP 1.6 has no GetVariables.
  submit(csms16J, "GetVariables", { getVariableData: [] });
  // @ts-expect-error OCPP 2.0.1 does not reset and resume.
  await call(csms201J, "Reset", { type: "ImmediateAndResume" });
  await call(csms21J, "Reset", { type: "ImmediateAndResume" });
  // @ts-expect-error A 1.6 payload cannot be submitted on OCPP 2.1.
  submit(station21J, "BootNotification", boot16);
  // @ts-expect-error A payload is that of the action.
  await call(station16J, "BootNotification", { idTag: "tag" });
  // @ts-expect-error A request has no other property.
  await call(station16J, "Authorize", { idTag: "tag", parentIdTag: "tag" });
  // @ts-expect-error PublishFirmware is for a Local Controller.
  await call(csms201J, "PublishFirmware", {} as v201.PublishFirmwareRequest);
  // @ts-expect-error UnpublishFirmware is for a Local Controller.
  submit(csms21J, "UnpublishFirmware", { checksum: "x" });
  // @ts-expect-error A station does not receive PublishFirmware.
  onCall(station21J, "PublishFirmware", () => ({ status: "Accepted" }));
  // @ts-expect-error An action is a name that the version settles.
  await call(station16J, "Heartbeat" as string, {});
}

async function sends() {
  await send(station21J, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error A SEND payload is that of the action.
  await send(station21J, "NotifyPeriodicEventStream", { id: 0 });
  // @ts-expect-error A station does not receive a SEND.
  onSend(station21J, "NotifyPeriodicEventStream", () => {});
  // @ts-expect-error A CSMS does not send a SEND.
  await send(csms21J, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error OCPP 1.6 has no SEND message.
  await send(station16J, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error OCPP 1.6 has no SEND message over SOAP either.
  await send(station16S, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error OCPP 2.0.1 has no SEND message.
  await send(station201J, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error OCPP 2.0.1 receives no SEND message.
  onSend(csms201J, "NotifyPeriodicEventStream", () => {});
  // @ts-expect-error A CALL action is not sent in a SEND.
  await send(station21J, "Heartbeat", {});
}

function handlers() {
  onCall(csms16J, "Authorize", ({ idTag }) => ({
    idTagInfo: { status: idTag === "" ? "Invalid" : "Accepted" },
  }));
  onCall(csms21J, "Heartbeat", async () => ({ currentTime: "2026-01-01T00:00:00Z" }));
  onCall(station16J, "GetLog", async (request) => {
    const type: "DiagnosticsLog" | "SecurityLog" = request.logType;
    return { status: "Accepted", filename: type };
  });
  onSend(csms21J, "NotifyPeriodicEventStream", async ({ data }) => {
    void data[0]?.v.toUpperCase();
  });
  // @ts-expect-error The response is that of the action.
  onCall(csms16J, "Authorize", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
  // @ts-expect-error An asynchronous response is that of the action too.
  onCall(csms21J, "Heartbeat", async () => ({ status: "Accepted" }));
  // @ts-expect-error A response is one of the version.
  onCall(station201J, "Reset", () => ({ status: "Scheduledd" }));
  // @ts-expect-error A CALL has a response.
  onCall(csms16J, "Heartbeat", () => {});
  // @ts-expect-error The request is that of the action.
  onCall(csms16J, "Authorize", ({ connectorId }) => ({ idTagInfo: { status: connectorId } }));
  // @ts-expect-error SOAP has no Security Whitepaper action to receive, from the CSMS.
  onCall(station16S, "GetLog", () => ({ status: "Accepted" }));
  // @ts-expect-error SOAP has no Security Whitepaper action to receive, from the station.
  onCall(csms16S, "SignCertificate", () => ({ status: "Accepted" }));
}

// An action that is a union does not mix the payloads of its members.
function unionActions(
  either: "Authorize" | "Heartbeat",
  any: SentAction<"1.6", "json", "station", "CALL">,
  received: "Reset" | "GetLog",
) {
  void call(
    station16J,
    // @ts-expect-error The action has not been narrowed: the error is on it.
    either,
    { idTag: "tag" },
  );
  onCall(
    station16J,
    // @ts-expect-error The action has not been narrowed: the error is on it.
    received,
    () => ({ status: "Accepted" }),
  );
  // @ts-expect-error The action has not been narrowed, whatever the payload.
  submit(station16J, either, {});
  // @ts-expect-error No payload suits every action of the session.
  void call(station16J, any, { idTag: "tag" });
  // @ts-expect-error No payload suits every action of the session, even an empty one.
  void call(station16J, any, {});
  // @ts-expect-error The action is one at a time with explicit type arguments too.
  void call<typeof station16J, "Authorize" | "Heartbeat">(station16J, "Heartbeat", { idTag: "" });
  if (either === "Authorize") void call(station16J, either, { idTag: "tag" });
  else void call(station16J, either, {});
}

// A session is narrowed before it is used, without any cast.
async function narrowing(session: NegotiatedSession) {
  // @ts-expect-error Nothing has been narrowed.
  await call(session, "Heartbeat", {});
  // @ts-expect-error Nothing has been narrowed.
  onCall(session, "DataTransfer", () => ({ status: "Accepted" }));
  // @ts-expect-error Nothing has been narrowed.
  await send(session, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error Nothing has been narrowed.
  onSend(session, "NotifyPeriodicEventStream", () => {});
  if (session.role === "station") {
    // @ts-expect-error The version has not been narrowed.
    await call(session, "Heartbeat", {});
    if (session.version === "1.6") {
      // @ts-expect-error The binding has not been narrowed.
      submit(session, "Authorize", { idTag: "tag" });
      if (session.binding === "json") await call(session, "SignCertificate", { csr: "csr" });
      // @ts-expect-error What is left is SOAP.
      else await call(session, "SignCertificate", { csr: "csr" });
    }
  }
  if (session.version === "2.1") {
    // @ts-expect-error The role has not been narrowed.
    await send(session, "NotifyPeriodicEventStream", stream);
    if (session.role === "station") await send(session, "NotifyPeriodicEventStream", stream);
    else onSend(session, "NotifyPeriodicEventStream", () => {});
  }
  if (session.binding === "soap" && session.role === "csms") {
    // @ts-expect-error The SOAP version has not been narrowed.
    await call(session, "Reset", { type: "Soft" });
    if (session.version === "1.6") await call(session, "Reset", { type: "Soft" });
  }
}

type Offered = readonly [Offer<"2.1">, Offer<"1.6">];
async function narrowingOffers(
  station: SessionOf<Endpoint<"station", Offered>>,
  csms: SessionOf<Endpoint<"csms", Offered>>,
) {
  // @ts-expect-error The version has not been narrowed.
  await send(station, "NotifyPeriodicEventStream", stream);
  // @ts-expect-error The version has not been narrowed.
  submit(station, "Heartbeat", {});
  // @ts-expect-error The version has not been narrowed.
  onCall(csms, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
  if (station.version === "2.1") await send(station, "NotifyPeriodicEventStream", stream);
  else await call(station, "SignCertificate", { csr: "csr" });
  if (csms.version === "2.1") onSend(csms, "NotifyPeriodicEventStream", () => {});
  else await call(csms, "GetLog", {} as RequestOf<"1.6", "GetLog">);
}

// `any` turns the checks off, as everywhere; `never` has no action.
async function untypedSessions(any: any, never: never) {
  const result = await call(any, "Whatever", { at: 1 });
  const value: Expect<Equal<typeof result, Result<any, CallFailure>>> = true;
  // @ts-expect-error No action is one of a session that cannot be.
  void call(never, "Heartbeat", {});
  return value;
}

void [calls, sends, handlers, unionActions, narrowing, narrowingOffers, untypedSessions];
