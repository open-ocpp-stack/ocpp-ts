// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 1.6
// edition: 2
// archiveSha256: 2a1d80284ca60449e85951fc55bc0538b5d45bd6f97c6d9228745acacb52c11b
// schemaManifestSha256: 566808ca0e5beb77b095224f5b554d0708288082f3a272a6f11c2eb4735a9517

export interface AuthorizeRequest {
  readonly idTag: string;
}

export interface AuthorizeResponse {
  readonly idTagInfo: {
    readonly expiryDate?: string;
    readonly parentIdTag?: string;
    readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
  };
}

export interface BootNotificationRequest {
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

export interface BootNotificationResponse {
  readonly status: "Accepted" | "Pending" | "Rejected";
  readonly currentTime: string;
  readonly interval: number;
}

export interface CancelReservationRequest {
  readonly reservationId: number;
}

export interface CancelReservationResponse {
  readonly status: "Accepted" | "Rejected";
}

export interface ChangeAvailabilityRequest {
  readonly connectorId: number;
  readonly type: "Inoperative" | "Operative";
}

export interface ChangeAvailabilityResponse {
  readonly status: "Accepted" | "Rejected" | "Scheduled";
}

export interface ChangeConfigurationRequest {
  readonly key: string;
  readonly value: string;
}

export interface ChangeConfigurationResponse {
  readonly status: "Accepted" | "Rejected" | "RebootRequired" | "NotSupported";
}

export interface ClearCacheRequest {
  readonly [key: string]: never;
}

export interface ClearCacheResponse {
  readonly status: "Accepted" | "Rejected";
}

export interface ClearChargingProfileRequest {
  readonly id?: number;
  readonly connectorId?: number;
  readonly chargingProfilePurpose?: "ChargePointMaxProfile" | "TxDefaultProfile" | "TxProfile";
  readonly stackLevel?: number;
}

export interface ClearChargingProfileResponse {
  readonly status: "Accepted" | "Unknown";
}

export interface DataTransferRequest {
  readonly vendorId: string;
  readonly messageId?: string;
  readonly data?: string;
}

export interface DataTransferResponse {
  readonly status: "Accepted" | "Rejected" | "UnknownMessageId" | "UnknownVendorId";
  readonly data?: string;
}

export interface DiagnosticsStatusNotificationRequest {
  readonly status: "Idle" | "Uploaded" | "UploadFailed" | "Uploading";
}

export interface DiagnosticsStatusNotificationResponse {
  readonly [key: string]: never;
}

export interface FirmwareStatusNotificationRequest {
  readonly status:
    | "Downloaded"
    | "DownloadFailed"
    | "Downloading"
    | "Idle"
    | "InstallationFailed"
    | "Installing"
    | "Installed";
}

export interface FirmwareStatusNotificationResponse {
  readonly [key: string]: never;
}

export interface GetCompositeScheduleRequest {
  readonly connectorId: number;
  readonly duration: number;
  readonly chargingRateUnit?: "A" | "W";
}

export interface GetCompositeScheduleResponse {
  readonly status: "Accepted" | "Rejected";
  readonly connectorId?: number;
  readonly scheduleStart?: string;
  readonly chargingSchedule?: {
    readonly duration?: number;
    readonly startSchedule?: string;
    readonly chargingRateUnit: "A" | "W";
    readonly chargingSchedulePeriod: readonly {
      readonly startPeriod: number;
      readonly limit: number;
      readonly numberPhases?: number;
    }[];
    readonly minChargingRate?: number;
  };
}

export interface GetConfigurationRequest {
  readonly key?: readonly string[];
}

export interface GetConfigurationResponse {
  readonly configurationKey?: readonly {
    readonly key: string;
    readonly readonly: boolean;
    readonly value?: string;
  }[];
  readonly unknownKey?: readonly string[];
}

export interface GetDiagnosticsRequest {
  readonly location: string;
  readonly retries?: number;
  readonly retryInterval?: number;
  readonly startTime?: string;
  readonly stopTime?: string;
}

export interface GetDiagnosticsResponse {
  readonly fileName?: string;
}

export interface GetLocalListVersionRequest {
  readonly [key: string]: never;
}

export interface GetLocalListVersionResponse {
  readonly listVersion: number;
}

export interface HeartbeatRequest {
  readonly [key: string]: never;
}

export interface HeartbeatResponse {
  readonly currentTime: string;
}

export interface MeterValuesRequest {
  readonly connectorId: number;
  readonly transactionId?: number;
  readonly meterValue: readonly {
    readonly timestamp: string;
    readonly sampledValue: readonly {
      readonly value: string;
      readonly context?:
        | "Interruption.Begin"
        | "Interruption.End"
        | "Sample.Clock"
        | "Sample.Periodic"
        | "Transaction.Begin"
        | "Transaction.End"
        | "Trigger"
        | "Other";
      readonly format?: "Raw" | "SignedData";
      readonly measurand?:
        | "Energy.Active.Export.Register"
        | "Energy.Active.Import.Register"
        | "Energy.Reactive.Export.Register"
        | "Energy.Reactive.Import.Register"
        | "Energy.Active.Export.Interval"
        | "Energy.Active.Import.Interval"
        | "Energy.Reactive.Export.Interval"
        | "Energy.Reactive.Import.Interval"
        | "Power.Active.Export"
        | "Power.Active.Import"
        | "Power.Offered"
        | "Power.Reactive.Export"
        | "Power.Reactive.Import"
        | "Power.Factor"
        | "Current.Import"
        | "Current.Export"
        | "Current.Offered"
        | "Voltage"
        | "Frequency"
        | "Temperature"
        | "SoC"
        | "RPM";
      readonly phase?:
        | "L1"
        | "L2"
        | "L3"
        | "N"
        | "L1-N"
        | "L2-N"
        | "L3-N"
        | "L1-L2"
        | "L2-L3"
        | "L3-L1";
      readonly location?: "Cable" | "EV" | "Inlet" | "Outlet" | "Body";
      readonly unit?:
        | "Wh"
        | "kWh"
        | "varh"
        | "kvarh"
        | "W"
        | "kW"
        | "VA"
        | "kVA"
        | "var"
        | "kvar"
        | "A"
        | "V"
        | "K"
        | "Celcius"
        | "Celsius"
        | "Fahrenheit"
        | "Percent";
    }[];
  }[];
}

export interface MeterValuesResponse {
  readonly [key: string]: never;
}

export interface RemoteStartTransactionRequest {
  readonly connectorId?: number;
  readonly idTag: string;
  readonly chargingProfile?: {
    readonly chargingProfileId: number;
    readonly transactionId?: number;
    readonly stackLevel: number;
    readonly chargingProfilePurpose: "ChargePointMaxProfile" | "TxDefaultProfile" | "TxProfile";
    readonly chargingProfileKind: "Absolute" | "Recurring" | "Relative";
    readonly recurrencyKind?: "Daily" | "Weekly";
    readonly validFrom?: string;
    readonly validTo?: string;
    readonly chargingSchedule: {
      readonly duration?: number;
      readonly startSchedule?: string;
      readonly chargingRateUnit: "A" | "W";
      readonly chargingSchedulePeriod: readonly {
        readonly startPeriod: number;
        readonly limit: number;
        readonly numberPhases?: number;
      }[];
      readonly minChargingRate?: number;
    };
  };
}

export interface RemoteStartTransactionResponse {
  readonly status: "Accepted" | "Rejected";
}

export interface RemoteStopTransactionRequest {
  readonly transactionId: number;
}

export interface RemoteStopTransactionResponse {
  readonly status: "Accepted" | "Rejected";
}

export interface ReserveNowRequest {
  readonly connectorId: number;
  readonly expiryDate: string;
  readonly idTag: string;
  readonly parentIdTag?: string;
  readonly reservationId: number;
}

export interface ReserveNowResponse {
  readonly status: "Accepted" | "Faulted" | "Occupied" | "Rejected" | "Unavailable";
}

export interface ResetRequest {
  readonly type: "Hard" | "Soft";
}

export interface ResetResponse {
  readonly status: "Accepted" | "Rejected";
}

export interface SendLocalListRequest {
  readonly listVersion: number;
  readonly localAuthorizationList?: readonly {
    readonly idTag: string;
    readonly idTagInfo?: {
      readonly expiryDate?: string;
      readonly parentIdTag?: string;
      readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
    };
  }[];
  readonly updateType: "Differential" | "Full";
}

export interface SendLocalListResponse {
  readonly status: "Accepted" | "Failed" | "NotSupported" | "VersionMismatch";
}

export interface SetChargingProfileRequest {
  readonly connectorId: number;
  readonly csChargingProfiles: {
    readonly chargingProfileId: number;
    readonly transactionId?: number;
    readonly stackLevel: number;
    readonly chargingProfilePurpose: "ChargePointMaxProfile" | "TxDefaultProfile" | "TxProfile";
    readonly chargingProfileKind: "Absolute" | "Recurring" | "Relative";
    readonly recurrencyKind?: "Daily" | "Weekly";
    readonly validFrom?: string;
    readonly validTo?: string;
    readonly chargingSchedule: {
      readonly duration?: number;
      readonly startSchedule?: string;
      readonly chargingRateUnit: "A" | "W";
      readonly chargingSchedulePeriod: readonly {
        readonly startPeriod: number;
        readonly limit: number;
        readonly numberPhases?: number;
      }[];
      readonly minChargingRate?: number;
    };
  };
}

export interface SetChargingProfileResponse {
  readonly status: "Accepted" | "Rejected" | "NotSupported";
}

export interface StartTransactionRequest {
  readonly connectorId: number;
  readonly idTag: string;
  readonly meterStart: number;
  readonly reservationId?: number;
  readonly timestamp: string;
}

export interface StartTransactionResponse {
  readonly idTagInfo: {
    readonly expiryDate?: string;
    readonly parentIdTag?: string;
    readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
  };
  readonly transactionId: number;
}

export interface StatusNotificationRequest {
  readonly connectorId: number;
  readonly errorCode:
    | "ConnectorLockFailure"
    | "EVCommunicationError"
    | "GroundFailure"
    | "HighTemperature"
    | "InternalError"
    | "LocalListConflict"
    | "NoError"
    | "OtherError"
    | "OverCurrentFailure"
    | "PowerMeterFailure"
    | "PowerSwitchFailure"
    | "ReaderFailure"
    | "ResetFailure"
    | "UnderVoltage"
    | "OverVoltage"
    | "WeakSignal";
  readonly info?: string;
  readonly status:
    | "Available"
    | "Preparing"
    | "Charging"
    | "SuspendedEVSE"
    | "SuspendedEV"
    | "Finishing"
    | "Reserved"
    | "Unavailable"
    | "Faulted";
  readonly timestamp?: string;
  readonly vendorId?: string;
  readonly vendorErrorCode?: string;
}

export interface StatusNotificationResponse {
  readonly [key: string]: never;
}

export interface StopTransactionRequest {
  readonly idTag?: string;
  readonly meterStop: number;
  readonly timestamp: string;
  readonly transactionId: number;
  readonly reason?:
    | "EmergencyStop"
    | "EVDisconnected"
    | "HardReset"
    | "Local"
    | "Other"
    | "PowerLoss"
    | "Reboot"
    | "Remote"
    | "SoftReset"
    | "UnlockCommand"
    | "DeAuthorized";
  readonly transactionData?: readonly {
    readonly timestamp: string;
    readonly sampledValue: readonly {
      readonly value: string;
      readonly context?:
        | "Interruption.Begin"
        | "Interruption.End"
        | "Sample.Clock"
        | "Sample.Periodic"
        | "Transaction.Begin"
        | "Transaction.End"
        | "Trigger"
        | "Other";
      readonly format?: "Raw" | "SignedData";
      readonly measurand?:
        | "Energy.Active.Export.Register"
        | "Energy.Active.Import.Register"
        | "Energy.Reactive.Export.Register"
        | "Energy.Reactive.Import.Register"
        | "Energy.Active.Export.Interval"
        | "Energy.Active.Import.Interval"
        | "Energy.Reactive.Export.Interval"
        | "Energy.Reactive.Import.Interval"
        | "Power.Active.Export"
        | "Power.Active.Import"
        | "Power.Offered"
        | "Power.Reactive.Export"
        | "Power.Reactive.Import"
        | "Power.Factor"
        | "Current.Import"
        | "Current.Export"
        | "Current.Offered"
        | "Voltage"
        | "Frequency"
        | "Temperature"
        | "SoC"
        | "RPM";
      readonly phase?:
        | "L1"
        | "L2"
        | "L3"
        | "N"
        | "L1-N"
        | "L2-N"
        | "L3-N"
        | "L1-L2"
        | "L2-L3"
        | "L3-L1";
      readonly location?: "Cable" | "EV" | "Inlet" | "Outlet" | "Body";
      readonly unit?:
        | "Wh"
        | "kWh"
        | "varh"
        | "kvarh"
        | "W"
        | "kW"
        | "VA"
        | "kVA"
        | "var"
        | "kvar"
        | "A"
        | "V"
        | "K"
        | "Celcius"
        | "Celsius"
        | "Fahrenheit"
        | "Percent";
    }[];
  }[];
}

export interface StopTransactionResponse {
  readonly idTagInfo?: {
    readonly expiryDate?: string;
    readonly parentIdTag?: string;
    readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
  };
}

export interface TriggerMessageRequest {
  readonly requestedMessage:
    | "BootNotification"
    | "DiagnosticsStatusNotification"
    | "FirmwareStatusNotification"
    | "Heartbeat"
    | "MeterValues"
    | "StatusNotification";
  readonly connectorId?: number;
}

export interface TriggerMessageResponse {
  readonly status: "Accepted" | "Rejected" | "NotImplemented";
}

export interface UnlockConnectorRequest {
  readonly connectorId: number;
}

export interface UnlockConnectorResponse {
  readonly status: "Unlocked" | "UnlockFailed" | "NotSupported";
}

export interface UpdateFirmwareRequest {
  readonly location: string;
  readonly retries?: number;
  readonly retrieveDate: string;
  readonly retryInterval?: number;
}

export interface UpdateFirmwareResponse {
  readonly [key: string]: never;
}

export interface CallRequests {
  Authorize: AuthorizeRequest;
  BootNotification: BootNotificationRequest;
  CancelReservation: CancelReservationRequest;
  ChangeAvailability: ChangeAvailabilityRequest;
  ChangeConfiguration: ChangeConfigurationRequest;
  ClearCache: ClearCacheRequest;
  ClearChargingProfile: ClearChargingProfileRequest;
  DataTransfer: DataTransferRequest;
  DiagnosticsStatusNotification: DiagnosticsStatusNotificationRequest;
  FirmwareStatusNotification: FirmwareStatusNotificationRequest;
  GetCompositeSchedule: GetCompositeScheduleRequest;
  GetConfiguration: GetConfigurationRequest;
  GetDiagnostics: GetDiagnosticsRequest;
  GetLocalListVersion: GetLocalListVersionRequest;
  Heartbeat: HeartbeatRequest;
  MeterValues: MeterValuesRequest;
  RemoteStartTransaction: RemoteStartTransactionRequest;
  RemoteStopTransaction: RemoteStopTransactionRequest;
  ReserveNow: ReserveNowRequest;
  Reset: ResetRequest;
  SendLocalList: SendLocalListRequest;
  SetChargingProfile: SetChargingProfileRequest;
  StartTransaction: StartTransactionRequest;
  StatusNotification: StatusNotificationRequest;
  StopTransaction: StopTransactionRequest;
  TriggerMessage: TriggerMessageRequest;
  UnlockConnector: UnlockConnectorRequest;
  UpdateFirmware: UpdateFirmwareRequest;
}

export interface CallResponses {
  Authorize: AuthorizeResponse;
  BootNotification: BootNotificationResponse;
  CancelReservation: CancelReservationResponse;
  ChangeAvailability: ChangeAvailabilityResponse;
  ChangeConfiguration: ChangeConfigurationResponse;
  ClearCache: ClearCacheResponse;
  ClearChargingProfile: ClearChargingProfileResponse;
  DataTransfer: DataTransferResponse;
  DiagnosticsStatusNotification: DiagnosticsStatusNotificationResponse;
  FirmwareStatusNotification: FirmwareStatusNotificationResponse;
  GetCompositeSchedule: GetCompositeScheduleResponse;
  GetConfiguration: GetConfigurationResponse;
  GetDiagnostics: GetDiagnosticsResponse;
  GetLocalListVersion: GetLocalListVersionResponse;
  Heartbeat: HeartbeatResponse;
  MeterValues: MeterValuesResponse;
  RemoteStartTransaction: RemoteStartTransactionResponse;
  RemoteStopTransaction: RemoteStopTransactionResponse;
  ReserveNow: ReserveNowResponse;
  Reset: ResetResponse;
  SendLocalList: SendLocalListResponse;
  SetChargingProfile: SetChargingProfileResponse;
  StartTransaction: StartTransactionResponse;
  StatusNotification: StatusNotificationResponse;
  StopTransaction: StopTransactionResponse;
  TriggerMessage: TriggerMessageResponse;
  UnlockConnector: UnlockConnectorResponse;
  UpdateFirmware: UpdateFirmwareResponse;
}

export type SendPayloads = Record<never, never>;
