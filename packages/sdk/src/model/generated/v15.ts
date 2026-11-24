// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 1.5
// Schemas derived by this project from the OCPP 1.5 WSDLs, not published by the Open Charge Alliance.
// archiveSha256: 36a50d16109077cfbff47f7e27a080f7e9a4807e4a7e1553a7af28365688a160
// wsdlSha256 (OCPP 1.5/OCPP_CentralSystemService_1.5_FINAL.wsdl.wsdl): fb7ad5464cb3aab7ebc903a7c90dd7462ff07b8de8181c72be9f876c791e2c1d
// wsdlSha256 (OCPP 1.5/OCPP_ChargePointService_1.5_FINAL.wsdl.wsdl): aff848dad98d9216b348181db53c7fb8b1e76305473fa604726f897e92f9b6e5
// derivedSchemaManifestSha256: eb25eed0553bf75a8565fe3918206d67c36ea1db38b797d0c992f6acebb9c844

export interface AuthorizeRequest {
  readonly idTag: string;
}

export interface AuthorizeResponse {
  readonly idTagInfo: {
    readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
    readonly expiryDate?: string;
    readonly parentIdTag?: string;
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
  readonly status: "Accepted" | "Rejected";
  readonly currentTime: string;
  readonly heartbeatInterval: number;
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
  readonly status: "Accepted" | "Rejected" | "NotSupported";
}

export interface ClearCacheRequest {
  readonly [key: string]: never;
}

export interface ClearCacheResponse {
  readonly status: "Accepted" | "Rejected";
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
  readonly status: "Uploaded" | "UploadFailed";
}

export interface DiagnosticsStatusNotificationResponse {
  readonly [key: string]: never;
}

export interface FirmwareStatusNotificationRequest {
  readonly status: "Downloaded" | "DownloadFailed" | "InstallationFailed" | "Installed";
}

export interface FirmwareStatusNotificationResponse {
  readonly [key: string]: never;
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
  readonly startTime?: string;
  readonly stopTime?: string;
  readonly retries?: number;
  readonly retryInterval?: number;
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
  readonly values?: readonly {
    readonly timestamp: string;
    readonly value: readonly {
      readonly value: string;
      readonly context?:
        | "Interruption.Begin"
        | "Interruption.End"
        | "Sample.Clock"
        | "Sample.Periodic"
        | "Transaction.Begin"
        | "Transaction.End";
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
        | "Power.Reactive.Export"
        | "Power.Reactive.Import"
        | "Current.Export"
        | "Current.Import"
        | "Voltage"
        | "Temperature";
      readonly location?: "Inlet" | "Outlet" | "Body";
      readonly unit?:
        | "Wh"
        | "kWh"
        | "varh"
        | "kvarh"
        | "W"
        | "kW"
        | "var"
        | "kvar"
        | "Amp"
        | "Volt"
        | "Celsius";
    }[];
  }[];
}

export interface MeterValuesResponse {
  readonly [key: string]: never;
}

export interface RemoteStartTransactionRequest {
  readonly idTag: string;
  readonly connectorId?: number;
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
  readonly updateType: "Differential" | "Full";
  readonly listVersion: number;
  readonly localAuthorisationList?: readonly {
    readonly idTag: string;
    readonly idTagInfo?: {
      readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
      readonly expiryDate?: string;
      readonly parentIdTag?: string;
    };
  }[];
  readonly hash?: string;
}

export interface SendLocalListResponse {
  readonly status: "Accepted" | "Failed" | "HashError" | "NotSupported" | "VersionMismatch";
  readonly hash?: string;
}

export interface StartTransactionRequest {
  readonly connectorId: number;
  readonly idTag: string;
  readonly timestamp: string;
  readonly meterStart: number;
  readonly reservationId?: number;
}

export interface StartTransactionResponse {
  readonly transactionId: number;
  readonly idTagInfo: {
    readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
    readonly expiryDate?: string;
    readonly parentIdTag?: string;
  };
}

export interface StatusNotificationRequest {
  readonly connectorId: number;
  readonly status: "Available" | "Occupied" | "Faulted" | "Unavailable" | "Reserved";
  readonly errorCode:
    | "ConnectorLockFailure"
    | "HighTemperature"
    | "Mode3Error"
    | "NoError"
    | "PowerMeterFailure"
    | "PowerSwitchFailure"
    | "ReaderFailure"
    | "ResetFailure"
    | "GroundFailure"
    | "OverCurrentFailure"
    | "UnderVoltage"
    | "WeakSignal"
    | "OtherError";
  readonly info?: string;
  readonly timestamp?: string;
  readonly vendorId?: string;
  readonly vendorErrorCode?: string;
}

export interface StatusNotificationResponse {
  readonly [key: string]: never;
}

export interface StopTransactionRequest {
  readonly transactionId: number;
  readonly idTag?: string;
  readonly timestamp: string;
  readonly meterStop: number;
  readonly transactionData?: readonly {
    readonly values?: readonly {
      readonly timestamp: string;
      readonly value: readonly {
        readonly value: string;
        readonly context?:
          | "Interruption.Begin"
          | "Interruption.End"
          | "Sample.Clock"
          | "Sample.Periodic"
          | "Transaction.Begin"
          | "Transaction.End";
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
          | "Power.Reactive.Export"
          | "Power.Reactive.Import"
          | "Current.Export"
          | "Current.Import"
          | "Voltage"
          | "Temperature";
        readonly location?: "Inlet" | "Outlet" | "Body";
        readonly unit?:
          | "Wh"
          | "kWh"
          | "varh"
          | "kvarh"
          | "W"
          | "kW"
          | "var"
          | "kvar"
          | "Amp"
          | "Volt"
          | "Celsius";
      }[];
    }[];
  }[];
}

export interface StopTransactionResponse {
  readonly idTagInfo?: {
    readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
    readonly expiryDate?: string;
    readonly parentIdTag?: string;
  };
}

export interface UnlockConnectorRequest {
  readonly connectorId: number;
}

export interface UnlockConnectorResponse {
  readonly status: "Accepted" | "Rejected";
}

export interface UpdateFirmwareRequest {
  readonly retrieveDate: string;
  readonly location: string;
  readonly retries?: number;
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
  DataTransfer: DataTransferRequest;
  DiagnosticsStatusNotification: DiagnosticsStatusNotificationRequest;
  FirmwareStatusNotification: FirmwareStatusNotificationRequest;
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
  StartTransaction: StartTransactionRequest;
  StatusNotification: StatusNotificationRequest;
  StopTransaction: StopTransactionRequest;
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
  DataTransfer: DataTransferResponse;
  DiagnosticsStatusNotification: DiagnosticsStatusNotificationResponse;
  FirmwareStatusNotification: FirmwareStatusNotificationResponse;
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
  StartTransaction: StartTransactionResponse;
  StatusNotification: StatusNotificationResponse;
  StopTransaction: StopTransactionResponse;
  UnlockConnector: UnlockConnectorResponse;
  UpdateFirmware: UpdateFirmwareResponse;
}

export type SendPayloads = Record<never, never>;
