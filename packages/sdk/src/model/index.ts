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
