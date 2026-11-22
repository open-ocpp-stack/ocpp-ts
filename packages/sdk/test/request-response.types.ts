import type {
  ActionRole,
  CallAction,
  RequestOf,
  ResponseOf,
  actionCatalog,
} from "../src/model/index.js";
import type * as v16 from "../src/model/generated/v16.js";
import type * as v201 from "../src/model/generated/v201.js";
import type * as v21 from "../src/model/generated/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type CallActions<V extends keyof typeof actionCatalog> = CallAction<V, ActionRole>;

// Each map is keyed by exactly the CALL actions of the catalog, in both directions.
export type Requests16 = Expect<Equal<keyof v16.CallRequests, CallActions<"1.6">>>;
export type Responses16 = Expect<Equal<keyof v16.CallResponses, CallActions<"1.6">>>;
export type Requests201 = Expect<Equal<keyof v201.CallRequests, CallActions<"2.0.1">>>;
export type Responses201 = Expect<Equal<keyof v201.CallResponses, CallActions<"2.0.1">>>;
export type Requests21 = Expect<Equal<keyof v21.CallRequests, CallActions<"2.1">>>;
export type Responses21 = Expect<Equal<keyof v21.CallResponses, CallActions<"2.1">>>;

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
