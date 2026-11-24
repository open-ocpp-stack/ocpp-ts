import type {
  ActionRole,
  CallAction,
  RequestOf,
  ResponseOf,
  actionCatalog,
} from "../src/model/index.js";
import type * as v12 from "../src/model/generated/v12.js";
import type * as v15 from "../src/model/generated/v15.js";
import type * as v16 from "../src/model/generated/v16.js";
import type * as v201 from "../src/model/generated/v201.js";
import type * as v21 from "../src/model/generated/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type CallActions<V extends keyof typeof actionCatalog> = CallAction<V, ActionRole>;

// Each map is keyed by exactly the CALL actions of the catalog, in both directions.
export type Requests12 = Expect<Equal<keyof v12.CallRequests, CallActions<"1.2">>>;
export type Responses12 = Expect<Equal<keyof v12.CallResponses, CallActions<"1.2">>>;
export type Requests15 = Expect<Equal<keyof v15.CallRequests, CallActions<"1.5">>>;
export type Responses15 = Expect<Equal<keyof v15.CallResponses, CallActions<"1.5">>>;
export type Requests16 = Expect<Equal<keyof v16.CallRequests, CallActions<"1.6">>>;
export type Responses16 = Expect<Equal<keyof v16.CallResponses, CallActions<"1.6">>>;
export type Requests201 = Expect<Equal<keyof v201.CallRequests, CallActions<"2.0.1">>>;
export type Responses201 = Expect<Equal<keyof v201.CallResponses, CallActions<"2.0.1">>>;
export type Requests21 = Expect<Equal<keyof v21.CallRequests, CallActions<"2.1">>>;
export type Responses21 = Expect<Equal<keyof v21.CallResponses, CallActions<"2.1">>>;

// Every action of 1.2 and 1.5 resolves to the generated type of its version.
export type EveryRequest12 = Expect<
  Equal<
    { [A in CallActions<"1.2">]: RequestOf<"1.2", A> },
    { [A in keyof v12.CallRequests]: v12.CallRequests[A] }
  >
>;
export type EveryResponse12 = Expect<
  Equal<
    { [A in CallActions<"1.2">]: ResponseOf<"1.2", A> },
    { [A in keyof v12.CallResponses]: v12.CallResponses[A] }
  >
>;
export type EveryRequest15 = Expect<
  Equal<
    { [A in CallActions<"1.5">]: RequestOf<"1.5", A> },
    { [A in keyof v15.CallRequests]: v15.CallRequests[A] }
  >
>;
export type EveryResponse15 = Expect<
  Equal<
    { [A in CallActions<"1.5">]: ResponseOf<"1.5", A> },
    { [A in keyof v15.CallResponses]: v15.CallResponses[A] }
  >
>;
export type Boot12 = Expect<
  Equal<RequestOf<"1.2", "BootNotification">, v12.BootNotificationRequest>
>;
export type DataTransferResponse15 = Expect<
  Equal<ResponseOf<"1.5", "DataTransfer">, v15.DataTransferResponse>
>;
export type Boot16 = Expect<
  Equal<RequestOf<"1.6", "BootNotification">, v16.BootNotificationRequest>
>;
export type Boot201 = Expect<
  Equal<RequestOf<"2.0.1", "BootNotification">, v201.BootNotificationRequest>
>;
export type BootResponse21 = Expect<
  Equal<ResponseOf<"2.1", "BootNotification">, v21.BootNotificationResponse>
>;
// Any sender: Reset is initiated by the CSMS, BootNotification by the station.
export type Reset21 = Expect<Equal<RequestOf<"2.1", "Reset">, v21.ResetRequest>>;

export const boot16: RequestOf<"1.6", "BootNotification"> = {
  chargePointVendor: "Vendor",
  chargePointModel: "Model",
};
export const boot201: RequestOf<"2.0.1", "BootNotification"> = {
  chargingStation: { model: "Model", vendorName: "Vendor" },
  reason: "PowerUp",
};
export const boot201As16: RequestOf<"2.0.1", "BootNotification"> = {
  // @ts-expect-error OCPP 2.0.1 BootNotification has no chargePointVendor
  chargePointVendor: "Vendor",
};
export const reset21: RequestOf<"2.1", "Reset"> = { type: "ImmediateAndResume" };
// @ts-expect-error ImmediateAndResume is new in OCPP 2.1
export const reset201: RequestOf<"2.0.1", "Reset"> = { type: "ImmediateAndResume" };
export const resetResponse16: ResponseOf<"1.6", "Reset"> = { status: "Accepted" };
// @ts-expect-error Scheduled is not an OCPP 1.6 Reset status
export const resetScheduled16: ResponseOf<"1.6", "Reset"> = { status: "Scheduled" };

// @ts-expect-error OCPP 1.2 has no DataTransfer
export type DataTransfer12 = RequestOf<"1.2", "DataTransfer">;
// @ts-expect-error OCPP 1.2 has no GetConfiguration
export type GetConfiguration12 = RequestOf<"1.2", "GetConfiguration">;
// @ts-expect-error TriggerMessage arrives with OCPP 1.6
export type TriggerMessage15 = RequestOf<"1.5", "TriggerMessage">;

export const bootResponse15: ResponseOf<"1.5", "BootNotification"> = {
  currentTime: "2026-01-01T00:00:00Z",
  heartbeatInterval: 60,
  status: "Accepted",
};
// @ts-expect-error OCPP 1.5 requires heartbeatInterval
export const bootWithoutInterval15: ResponseOf<"1.5", "BootNotification"> = {
  currentTime: "2026-01-01T00:00:00Z",
  status: "Accepted",
};
export const bootWithInterval15: ResponseOf<"1.5", "BootNotification"> = {
  currentTime: "2026-01-01T00:00:00Z",
  heartbeatInterval: 60,
  // @ts-expect-error interval is the OCPP 1.6 name of heartbeatInterval
  interval: 60,
  status: "Accepted",
};
export const bootResponse12: ResponseOf<"1.2", "BootNotification"> = { status: "Accepted" };
// @ts-expect-error Pending arrives with OCPP 1.6
export const bootPending12: ResponseOf<"1.2", "BootNotification"> = { status: "Pending" };

export type RemoteStart12 = Expect<
  Equal<
    RequestOf<"1.2", "RemoteStartTransaction">,
    { readonly idTag: string; readonly connectorId?: number }
  >
>;
export const remoteStart12: RequestOf<"1.2", "RemoteStartTransaction"> = { idTag: "A" };
export const remoteStartProfile15: RequestOf<"1.5", "RemoteStartTransaction"> = {
  idTag: "A",
  // @ts-expect-error charging profiles arrive with OCPP 1.6
  chargingProfile: {},
};

export const meterValues12: RequestOf<"1.2", "MeterValues"> = {
  connectorId: 1,
  values: [{ timestamp: "2026-01-01T00:00:00Z", value: 10 }],
};
// OCPP 1.5 nests the samples: values[].value[].value is the reading.
export const meterValues15: RequestOf<"1.5", "MeterValues"> = {
  connectorId: 1,
  transactionId: 2,
  values: [
    {
      timestamp: "2026-01-01T00:00:00Z",
      value: [{ value: "10", context: "Sample.Periodic", format: "Raw" }],
    },
  ],
};
export const meterValuesFlat15: RequestOf<"1.5", "MeterValues"> = {
  connectorId: 1,
  // @ts-expect-error a 1.5 value is a list of samples, not the 1.2 integer
  values: [{ timestamp: "2026-01-01T00:00:00Z", value: 10 }],
};
export const meterValuesAs16: RequestOf<"1.5", "MeterValues"> = {
  connectorId: 1,
  // @ts-expect-error meterValue is the OCPP 1.6 name
  meterValue: [],
};

// @ts-expect-error CostUpdated is unknown in OCPP 1.6
export type UnknownAction = RequestOf<"1.6", "CostUpdated">;
// @ts-expect-error NotifyPeriodicEventStream is a SEND, not a CALL
export type SendRequest = RequestOf<"2.1", "NotifyPeriodicEventStream">;
// @ts-expect-error NotifyPeriodicEventStream has no CALL response
export type SendResponse = ResponseOf<"2.1", "NotifyPeriodicEventStream">;
// @ts-expect-error OCPP 2.0 is not a supported version
export type UnsupportedVersion = RequestOf<"2.0", "BootNotification">;
export const bootResponse: ResponseOf<"1.6", "BootNotification"> = {
  currentTime: "2026-01-01T00:00:00Z",
  interval: 60,
  status: "Accepted",
};
export const responseAsRequest: RequestOf<"1.6", "BootNotification"> = {
  // @ts-expect-error a response is not a request
  currentTime: "2026-01-01T00:00:00Z",
  interval: 60,
  status: "Accepted",
};
