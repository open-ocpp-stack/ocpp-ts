// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 1.5
// Schemas derived by this project from the OCPP 1.5 WSDLs, not published by the Open Charge Alliance.
// archiveSha256: 36a50d16109077cfbff47f7e27a080f7e9a4807e4a7e1553a7af28365688a160
// wsdlSha256 (OCPP 1.5/OCPP_CentralSystemService_1.5_FINAL.wsdl.wsdl): fb7ad5464cb3aab7ebc903a7c90dd7462ff07b8de8181c72be9f876c791e2c1d
// wsdlSha256 (OCPP 1.5/OCPP_ChargePointService_1.5_FINAL.wsdl.wsdl): aff848dad98d9216b348181db53c7fb8b1e76305473fa604726f897e92f9b6e5
// derivedSchemaManifestSha256: eb25eed0553bf75a8565fe3918206d67c36ea1db38b797d0c992f6acebb9c844

export type AuthorizeRequest = {
  readonly idTag: string;
};

export type AuthorizeResponse = {
  readonly idTagInfo: {
    readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
    readonly expiryDate?: string;
    readonly parentIdTag?: string;
  };
};

export type BootNotificationRequest = {
  readonly chargePointVendor: string;
  readonly chargePointModel: string;
  readonly chargePointSerialNumber?: string;
  readonly chargeBoxSerialNumber?: string;
  readonly firmwareVersion?: string;
  readonly iccid?: string;
  readonly imsi?: string;
  readonly meterType?: string;
  readonly meterSerialNumber?: string;
};

export type BootNotificationResponse = {
  readonly status: "Accepted" | "Rejected";
  readonly currentTime: string;
  readonly heartbeatInterval: number;
};

export type CancelReservationRequest = {
  readonly reservationId: number;
};

export type CancelReservationResponse = {
  readonly status: "Accepted" | "Rejected";
};

export type ChangeAvailabilityRequest = {
  readonly connectorId: number;
  readonly type: "Inoperative" | "Operative";
};

export type ChangeAvailabilityResponse = {
  readonly status: "Accepted" | "Rejected" | "Scheduled";
};

export type ChangeConfigurationRequest = {
  readonly key: string;
  readonly value: string;
};

export type ChangeConfigurationResponse = {
  readonly status: "Accepted" | "Rejected" | "NotSupported";
};

export type ClearCacheRequest = {
  readonly [key: string]: never;
};

export type ClearCacheResponse = {
  readonly status: "Accepted" | "Rejected";
};

export type DataTransferRequest = {
  readonly vendorId: string;
  readonly messageId?: string;
  readonly data?: string;
};

export type DataTransferResponse = {
  readonly status: "Accepted" | "Rejected" | "UnknownMessageId" | "UnknownVendorId";
  readonly data?: string;
};

export type DiagnosticsStatusNotificationRequest = {
  readonly status: "Uploaded" | "UploadFailed";
};

export type DiagnosticsStatusNotificationResponse = {
  readonly [key: string]: never;
};

export type FirmwareStatusNotificationRequest = {
  readonly status: "Downloaded" | "DownloadFailed" | "InstallationFailed" | "Installed";
};

export type FirmwareStatusNotificationResponse = {
  readonly [key: string]: never;
};

export type GetConfigurationRequest = {
  readonly key?: readonly string[];
};

export type GetConfigurationResponse = {
  readonly configurationKey?: readonly {
    readonly key: string;
    readonly readonly: boolean;
    readonly value?: string;
  }[];
  readonly unknownKey?: readonly string[];
};

export type GetDiagnosticsRequest = {
  readonly location: string;
  readonly startTime?: string;
  readonly stopTime?: string;
  readonly retries?: number;
  readonly retryInterval?: number;
};

export type GetDiagnosticsResponse = {
  readonly fileName?: string;
};

export type GetLocalListVersionRequest = {
  readonly [key: string]: never;
};

export type GetLocalListVersionResponse = {
  readonly listVersion: number;
};

export type HeartbeatRequest = {
  readonly [key: string]: never;
};

export type HeartbeatResponse = {
  readonly currentTime: string;
};

export type MeterValuesRequest = {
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
};

export type MeterValuesResponse = {
  readonly [key: string]: never;
};

export type RemoteStartTransactionRequest = {
  readonly idTag: string;
  readonly connectorId?: number;
};

export type RemoteStartTransactionResponse = {
  readonly status: "Accepted" | "Rejected";
};

export type RemoteStopTransactionRequest = {
  readonly transactionId: number;
};

export type RemoteStopTransactionResponse = {
  readonly status: "Accepted" | "Rejected";
};

export type ReserveNowRequest = {
  readonly connectorId: number;
  readonly expiryDate: string;
  readonly idTag: string;
  readonly parentIdTag?: string;
  readonly reservationId: number;
};

export type ReserveNowResponse = {
  readonly status: "Accepted" | "Faulted" | "Occupied" | "Rejected" | "Unavailable";
};

export type ResetRequest = {
  readonly type: "Hard" | "Soft";
};

export type ResetResponse = {
  readonly status: "Accepted" | "Rejected";
};

export type SendLocalListRequest = {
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
};

export type SendLocalListResponse = {
  readonly status: "Accepted" | "Failed" | "HashError" | "NotSupported" | "VersionMismatch";
  readonly hash?: string;
};

export type StartTransactionRequest = {
  readonly connectorId: number;
  readonly idTag: string;
  readonly timestamp: string;
  readonly meterStart: number;
  readonly reservationId?: number;
};

export type StartTransactionResponse = {
  readonly transactionId: number;
  readonly idTagInfo: {
    readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
    readonly expiryDate?: string;
    readonly parentIdTag?: string;
  };
};

export type StatusNotificationRequest = {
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
};

export type StatusNotificationResponse = {
  readonly [key: string]: never;
};

export type StopTransactionRequest = {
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
};

export type StopTransactionResponse = {
  readonly idTagInfo?: {
    readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
    readonly expiryDate?: string;
    readonly parentIdTag?: string;
  };
};

export type UnlockConnectorRequest = {
  readonly connectorId: number;
};

export type UnlockConnectorResponse = {
  readonly status: "Accepted" | "Rejected";
};

export type UpdateFirmwareRequest = {
  readonly retrieveDate: string;
  readonly location: string;
  readonly retries?: number;
  readonly retryInterval?: number;
};

export type UpdateFirmwareResponse = {
  readonly [key: string]: never;
};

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
