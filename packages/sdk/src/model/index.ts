import { actionCatalog as generatedActionCatalog } from "./generated/actions.js";
import type * as v16 from "./generated/v16.js";
import type * as v201 from "./generated/v201.js";
import type * as v21 from "./generated/v21.js";

export type Version = "1.6" | "2.0.1" | "2.1";
export type Binding = "json" | "soap";
export type Role = "station" | "csms";
export type BindingFor<V extends Version> = V extends "1.6" ? Binding : "json";

export type ProtocolProfile =
  | { readonly version: "1.6"; readonly binding: "json" }
  | { readonly version: "1.6"; readonly binding: "soap" }
  | { readonly version: "2.0.1"; readonly binding: "json" }
  | { readonly version: "2.1"; readonly binding: "json" };

export type JsonProfile = Extract<ProtocolProfile, { binding: "json" }>;

export type EndpointConfig = {
  readonly role: Role;
  readonly offers: readonly [ProtocolProfile, ...ProtocolProfile[]];
};

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export interface BootNotification16Request {
  readonly chargePointVendor: string;
  readonly chargePointModel: string;
  readonly chargePointSerialNumber?: string;
  readonly chargeBoxSerialNumber?: string;
  readonly firmwareVersion?: string;
  readonly iccid?: string;
  readonly imsi?: string;
  readonly meterType?: string;
  readonly meterSerialNumber?: string;
}

interface Modem {
  readonly iccid?: string;
  readonly imsi?: string;
  readonly customData?: CustomData;
}

interface CustomData {
  readonly vendorId: string;
  readonly [extension: string]: unknown;
}

interface StatusInfo {
  readonly reasonCode: string;
  readonly additionalInfo?: string;
  readonly customData?: CustomData;
}

export interface BootNotification2xRequest {
  readonly chargingStation: {
    readonly model: string;
    readonly vendorName: string;
    readonly serialNumber?: string;
    readonly firmwareVersion?: string;
    readonly modem?: Modem;
    readonly customData?: CustomData;
  };
  readonly reason:
    | "ApplicationReset"
    | "FirmwareUpdate"
    | "LocalReset"
    | "PowerUp"
    | "RemoteReset"
    | "ScheduledReset"
    | "Triggered"
    | "Unknown"
    | "Watchdog";
  readonly customData?: CustomData;
}

export interface BootNotification16Response {
  readonly currentTime: string;
  readonly interval: number;
  readonly status: "Accepted" | "Pending" | "Rejected";
}

export interface BootNotification2xResponse extends BootNotification16Response {
  readonly statusInfo?: StatusInfo;
  readonly customData?: CustomData;
}

export interface Reset16Request {
  readonly type: "Hard" | "Soft";
}

export interface Reset2xRequest<V extends "2.0.1" | "2.1"> {
  readonly type: "Immediate" | "OnIdle" | (V extends "2.1" ? "ImmediateAndResume" : never);
  readonly evseId?: number;
  readonly customData?: CustomData;
}

export interface Reset16Response {
  readonly status: "Accepted" | "Rejected";
}

export interface Reset2xResponse {
  readonly status: Reset16Response["status"] | "Scheduled";
  readonly statusInfo?: StatusInfo;
  readonly customData?: CustomData;
}

interface StreamDataElement {
  readonly t: number;
  readonly v: string;
  readonly customData?: CustomData;
}

export interface NotifyPeriodicEventStream {
  readonly id: number;
  readonly pending: number;
  readonly basetime: string;
  readonly data: readonly [StreamDataElement, ...StreamDataElement[]];
  readonly customData?: CustomData;
}

export const prototypeActions = Object.freeze({
  station: Object.freeze({ CALL: "BootNotification", SEND: "NotifyPeriodicEventStream" } as const),
  csms: Object.freeze({ CALL: "Reset" } as const),
});

type ActionCatalog = typeof generatedActionCatalog;
type Direction = { readonly sender: ActionRole; readonly receiver: ActionRole };
type DirectionsOf<
  V extends Version,
  A,
  Kind extends "CALL" | "SEND",
> = A extends keyof ActionCatalog[V]
  ? ActionCatalog[V][A] extends { readonly [K in Kind]: readonly (infer D extends Direction)[] }
    ? D
    : never
  : never;
type ActionsWith<
  V extends Version,
  Kind extends "CALL" | "SEND",
  Sender extends ActionRole,
> = V extends Version
  ? {
      [A in ActionName<V>]: [
        Extract<DirectionsOf<V, A, Kind>, { readonly sender: Sender }>,
      ] extends [never]
        ? never
        : A;
    }[ActionName<V>]
  : never;

/** Party that can send an OCPP-J message, including the OCPP 2.x Local Controller. */
export type ActionRole = "station" | "csms" | "local-controller";

/** Every JSON action of version `V`, whether it is sent as CALL or as SEND. */
export type ActionName<V extends Version> = V extends Version
  ? keyof ActionCatalog[V] & string
  : never;

/** Actions that `Sender` may initiate as a CALL in version `V`. */
export type CallAction<V extends Version, Sender extends ActionRole> = ActionsWith<
  V,
  "CALL",
  Sender
>;

/** Actions that `Sender` may send as a SEND in version `V`; `never` for 1.6 and 2.0.1. */
export type SendAction<V extends Version, Sender extends ActionRole = ActionRole> = ActionsWith<
  V,
  "SEND",
  Sender
>;

/** Roles that may initiate action `A` in version `V`, as CALL or as SEND. */
export type InitiatorOf<V extends Version, A extends ActionName<V>> = V extends Version
  ? (DirectionsOf<V, A, "CALL"> | DirectionsOf<V, A, "SEND">)["sender"]
  : never;

type CallRequestMaps = {
  readonly "1.6": v16.CallRequests;
  readonly "2.0.1": v201.CallRequests;
  readonly "2.1": v21.CallRequests;
};
type CallResponseMaps = {
  readonly "1.6": v16.CallResponses;
  readonly "2.0.1": v201.CallResponses;
  readonly "2.1": v21.CallResponses;
};
type PayloadIn<Maps extends Record<Version, object>, V extends Version, A> = V extends Version
  ? A extends keyof Maps[V]
    ? Maps[V][A]
    : never
  : never;

/** Request payload of CALL action `A` in version `V`, whoever initiates it. */
export type RequestOf<V extends Version, A extends CallAction<V, ActionRole>> = PayloadIn<
  CallRequestMaps,
  V,
  A
>;

/** Response payload of CALL action `A` in version `V`, whoever initiates it. */
export type ResponseOf<V extends Version, A extends CallAction<V, ActionRole>> = PayloadIn<
  CallResponseMaps,
  V,
  A
>;

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Deeply frozen catalog of JSON actions per version, with CALL and SEND directions. */
export const actionCatalog: ActionCatalog = deepFreeze(generatedActionCatalog);
