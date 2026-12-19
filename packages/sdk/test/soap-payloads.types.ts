// The payload types of OCPP-S 1.6 (ADR 0020, D2): the WSDL's messages, through
// every API built on RequestOf and ResponseOf, with the JSON types unchanged.
import { call, onCall, onCalls } from "../src/index.js";
import type { CallHandler, CallRequest, CallResponse } from "../src/rpc/actions.js";
import type { CallAction, RequestOf, ResponseOf, Session } from "../src/index.js";
import type { soap, MeterValuesRequest as JsonMeterValues } from "../src/model/v16.js";
import { createSoapEndpoint, openLogicalSession } from "../src/rpc/transport.js";
import type { Channel } from "../src/rpc/transport.js";
import { bindingOffer16 } from "./binding-offer.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function same<A, B>(equal: Equal<A, B>) {
  void equal;
}

type SoapMeterValues = RequestOf<"1.6", "MeterValues", "soap">;
type Sampled = { readonly value: string; readonly unit?: "Celsius" };
const period = { startPeriod: 0, limit: 16 };
const schedule = { chargingRateUnit: "A", chargingSchedulePeriod: [period] } as const;

/** The JSON spelling means what it meant; the binding is a third, optional parameter. */
export function defaults() {
  same<RequestOf<"1.6", "MeterValues">, JsonMeterValues>(true);
  same<RequestOf<"1.6", "MeterValues", "json">, JsonMeterValues>(true);
  same<SoapMeterValues, soap.MeterValuesRequest>(true);
  // A message whose OCPP-S shape is its OCPP-J one is the OCPP-J type itself.
  same<RequestOf<"1.6", "Heartbeat", "soap">, RequestOf<"1.6", "Heartbeat">>(true);
  same<ResponseOf<"1.6", "BootNotification", "soap">, ResponseOf<"1.6", "BootNotification">>(true);
  same<ResponseOf<"1.6", "GetCompositeSchedule", "soap">, soap.GetCompositeScheduleResponse>(true);
  same<
    CallAction<"1.6", "station", "soap">,
    keyof soap.CallRequests & CallAction<"1.6", "station">
  >(true);
}

/** What the WSDL says that the JSON schema does not, a type says. */
export function shapes() {
  // The WSDL lets a MeterValues.req carry no meterValue.
  const none: SoapMeterValues = { connectorId: 1 };
  // @ts-expect-error OCPP-J requires meterValue.
  const json: JsonMeterValues = { connectorId: 1 };
  // A required unbounded list has an item at least.
  const one: SoapMeterValues = {
    connectorId: 1,
    meterValue: [{ timestamp: "2026-12-19T00:00:00Z", sampledValue: [{ value: "1" }] }],
  };
  const empty: SoapMeterValues = {
    connectorId: 1,
    // @ts-expect-error A required list of the WSDL is never empty.
    meterValue: [{ timestamp: "2026-12-19T00:00:00Z", sampledValue: [] }],
  };
  const sampled: Sampled = { value: "1", unit: "Celsius" };
  const celsius: SoapMeterValues = {
    connectorId: 1,
    meterValue: [{ timestamp: "2026-12-19T00:00:00Z", sampledValue: [sampled] }],
  };
  const celcius: SoapMeterValues = {
    connectorId: 1,
    // @ts-expect-error The WSDL has no Celcius, the misspelling OCPP-J allows.
    meterValue: [{ timestamp: "t", sampledValue: [{ value: "1", unit: "Celcius" }] }],
  };
  // Nested: the transaction data of a StopTransaction.req.
  const stop: RequestOf<"1.6", "StopTransaction", "soap"> = {
    meterStop: 0,
    timestamp: "2026-12-19T00:00:00Z",
    transactionId: 1,
    // @ts-expect-error The sampled values of a transaction datum are never empty.
    transactionData: [{ timestamp: "2026-12-19T00:00:00Z", sampledValue: [] }],
  };
  // Inside a charging profile of a CSMS request.
  const start: RequestOf<"1.6", "RemoteStartTransaction", "soap"> = {
    idTag: "TAG",
    chargingProfile: {
      chargingProfileId: 1,
      stackLevel: 0,
      chargingProfilePurpose: "TxProfile",
      chargingProfileKind: "Absolute",
      chargingSchedule: schedule,
    },
  };
  // The read side: a non-empty tuple has a first item.
  const first = (request: SoapMeterValues) => request.meterValue?.[0]?.sampledValue[0].value;
  return [none, json, one, empty, celsius, celcius, stop, start, first];
}

/** A version or a pair without a SOAP binding does not compile. */
export function unsupported() {
  // @ts-expect-error OCPP 2.0.1 has no SOAP binding.
  type Modern = RequestOf<"2.0.1", "Heartbeat", "soap">;
  // @ts-expect-error SignCertificate has a JSON binding only.
  type Security = RequestOf<"1.6", "SignCertificate", "soap">;
  same<CallRequest<"2.0.1", "Heartbeat", never, "soap">, never>(true);
  return [] as unknown as [Modern, Security];
}

declare const channel: Channel;
const options = {
  identity: "CP1",
  channel,
  initiator: () => "peer" as const,
  reason: () => "closed" as const,
};

/** The session APIs carry the binding of their session. */
export function sessions() {
  const csms = openLogicalSession(
    createSoapEndpoint("csms", { offers: [bindingOffer16()] }),
    "csms",
    options,
  ).session;
  const station = openLogicalSession(
    createSoapEndpoint("station", { offers: [bindingOffer16()] }),
    "station",
    options,
  ).session;
  same<typeof csms, Session<"1.6", "soap", "csms">>(true);
  // A handler gets the WSDL's message: meterValue may be absent.
  onCall(csms, "MeterValues", (request) => {
    same<typeof request, soap.MeterValuesRequest>(true);
    return {};
  });
  onCalls(csms, {
    StopTransaction: (request) => {
      same<typeof request, soap.StopTransactionRequest>(true);
      return {};
    },
  });
  // A request is checked against the WSDL's message.
  void call(station, "MeterValues", { connectorId: 1 });
  void call(station, "MeterValues", {
    connectorId: 1,
    // @ts-expect-error A required list of the WSDL is never empty.
    meterValue: [{ timestamp: "t", sampledValue: [] }],
  });
  // The response of a CALL is the WSDL's: a schedule period at least.
  void call(csms, "GetCompositeSchedule", { connectorId: 1, duration: 60 }).then((result) => {
    if (result.ok) same<typeof result.value, soap.GetCompositeScheduleResponse>(true);
  });
  // A station's handler answers the WSDL's response.
  onCall(station, "GetCompositeSchedule", () => ({
    status: "Accepted",
    // @ts-expect-error The periods of a schedule are never empty.
    chargingSchedule: { chargingRateUnit: "A", chargingSchedulePeriod: [] },
  }));
  same<
    CallHandler<"1.6", "MeterValues", never, unknown, "soap">,
    CallHandler<"1.6", "MeterValues", never, unknown>
  >(false);
  same<CallResponse<"1.6", "Heartbeat", never, "soap">, CallResponse<"1.6", "Heartbeat">>(true);
}
