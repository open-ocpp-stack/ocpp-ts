// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 1.2
// Schemas derived by this project from the OCPP 1.2 WSDLs, not published by the Open Charge Alliance.
// archiveSha256: 74ce66710971de0393602ba4ac56cdcfd5e9c0d3c990d45ccb57e93f501d0461
// wsdlSha256 (OCPP 1.2/CentralSystemService.wsdl.wsdl): dbfc3c95e11ebd347f721e2072d885a71201bde6f92d0cf17b507beeea464241
// wsdlSha256 (OCPP 1.2/ChargePointService.wsdl.wsdl): 62a9ca425f6fd18aff25e2ba5b721c8e77fbae5880d71bebf7d7de8dca27bf40
// derivedSchemaManifestSha256: eb25eed0553bf75a8565fe3918206d67c36ea1db38b797d0c992f6acebb9c844
// derivedSchemaException: 1.2-remote-start-transaction-connector-id (packages/sdk/derived-schemas/v12/RemoteStartTransaction.json)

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
  readonly currentTime?: string;
  readonly heartbeatInterval?: number;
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

export type HeartbeatRequest = {
  readonly [key: string]: never;
};

export type HeartbeatResponse = {
  readonly currentTime: string;
};

export type MeterValuesRequest = {
  readonly connectorId: number;
  readonly values?: readonly {
    readonly timestamp: string;
    readonly value: number;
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

export type ResetRequest = {
  readonly type: "Hard" | "Soft";
};

export type ResetResponse = {
  readonly status: "Accepted" | "Rejected";
};

export type StartTransactionRequest = {
  readonly connectorId: number;
  readonly idTag: string;
  readonly timestamp: string;
  readonly meterStart: number;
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
  readonly status: "Available" | "Occupied" | "Faulted" | "Unavailable";
  readonly errorCode:
    | "ConnectorLockFailure"
    | "HighTemperature"
    | "Mode3Error"
    | "NoError"
    | "PowerMeterFailure"
    | "PowerSwitchFailure"
    | "ReaderFailure"
    | "ResetFailure";
};

export type StatusNotificationResponse = {
  readonly [key: string]: never;
};

export type StopTransactionRequest = {
  readonly transactionId: number;
  readonly idTag?: string;
  readonly timestamp: string;
  readonly meterStop: number;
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
  ChangeAvailability: ChangeAvailabilityRequest;
  ChangeConfiguration: ChangeConfigurationRequest;
  ClearCache: ClearCacheRequest;
  DiagnosticsStatusNotification: DiagnosticsStatusNotificationRequest;
  FirmwareStatusNotification: FirmwareStatusNotificationRequest;
  GetDiagnostics: GetDiagnosticsRequest;
  Heartbeat: HeartbeatRequest;
  MeterValues: MeterValuesRequest;
  RemoteStartTransaction: RemoteStartTransactionRequest;
  RemoteStopTransaction: RemoteStopTransactionRequest;
  Reset: ResetRequest;
  StartTransaction: StartTransactionRequest;
  StatusNotification: StatusNotificationRequest;
  StopTransaction: StopTransactionRequest;
  UnlockConnector: UnlockConnectorRequest;
  UpdateFirmware: UpdateFirmwareRequest;
}

export interface CallResponses {
  Authorize: AuthorizeResponse;
  BootNotification: BootNotificationResponse;
  ChangeAvailability: ChangeAvailabilityResponse;
  ChangeConfiguration: ChangeConfigurationResponse;
  ClearCache: ClearCacheResponse;
  DiagnosticsStatusNotification: DiagnosticsStatusNotificationResponse;
  FirmwareStatusNotification: FirmwareStatusNotificationResponse;
  GetDiagnostics: GetDiagnosticsResponse;
  Heartbeat: HeartbeatResponse;
  MeterValues: MeterValuesResponse;
  RemoteStartTransaction: RemoteStartTransactionResponse;
  RemoteStopTransaction: RemoteStopTransactionResponse;
  Reset: ResetResponse;
  StartTransaction: StartTransactionResponse;
  StatusNotification: StatusNotificationResponse;
  StopTransaction: StopTransactionResponse;
  UnlockConnector: UnlockConnectorResponse;
  UpdateFirmware: UpdateFirmwareResponse;
}

export type SendPayloads = Record<never, never>;
