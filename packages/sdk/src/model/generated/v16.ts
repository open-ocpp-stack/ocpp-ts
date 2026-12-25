// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 1.6
// edition: 2
// archiveSha256: 2a1d80284ca60449e85951fc55bc0538b5d45bd6f97c6d9228745acacb52c11b
// supplement: security-whitepaper Edition 4
// supplementArchiveSha256: 158b883e8ee712fd80fad3610b69fad355f7831d7a0ccdd996ce6b5452ce6859
// schemaManifestSha256: 64b6644dd1c964785dfacbbba4fc62389becec6b353c310af18229b8621cac26

export type AuthorizeRequest = {
  readonly idTag: string;
};

export type AuthorizeResponse = {
  readonly idTagInfo: {
    readonly expiryDate?: string;
    readonly parentIdTag?: string;
    readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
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
  readonly status: "Accepted" | "Pending" | "Rejected";
  readonly currentTime: string;
  readonly interval: number;
};

export type CancelReservationRequest = {
  readonly reservationId: number;
};

export type CancelReservationResponse = {
  readonly status: "Accepted" | "Rejected";
};

export type CertificateHashDataType = {
  readonly hashAlgorithm: HashAlgorithmEnumType;
  readonly issuerNameHash: string;
  readonly issuerKeyHash: string;
  readonly serialNumber: string;
};

export type CertificateSignedRequest = {
  readonly certificateChain: string;
};

export type CertificateSignedResponse = {
  readonly status: CertificateSignedStatusEnumType;
};

export type CertificateSignedStatusEnumType = "Accepted" | "Rejected";

export type CertificateUseEnumType = "CentralSystemRootCertificate" | "ManufacturerRootCertificate";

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
  readonly status: "Accepted" | "Rejected" | "RebootRequired" | "NotSupported";
};

export type ClearCacheRequest = {
  readonly [key: string]: never;
};

export type ClearCacheResponse = {
  readonly status: "Accepted" | "Rejected";
};

export type ClearChargingProfileRequest = {
  readonly id?: number;
  readonly connectorId?: number;
  readonly chargingProfilePurpose?: "ChargePointMaxProfile" | "TxDefaultProfile" | "TxProfile";
  readonly stackLevel?: number;
};

export type ClearChargingProfileResponse = {
  readonly status: "Accepted" | "Unknown";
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

export type DeleteCertificateRequest = {
  readonly certificateHashData: CertificateHashDataType;
};

export type DeleteCertificateResponse = {
  readonly status: DeleteCertificateStatusEnumType;
};

export type DeleteCertificateStatusEnumType = "Accepted" | "Failed" | "NotFound";

export type DiagnosticsStatusNotificationRequest = {
  readonly status: "Idle" | "Uploaded" | "UploadFailed" | "Uploading";
};

export type DiagnosticsStatusNotificationResponse = {
  readonly [key: string]: never;
};

export type ExtendedTriggerMessageRequest = {
  readonly requestedMessage: MessageTriggerEnumType;
  readonly connectorId?: number;
};

export type ExtendedTriggerMessageResponse = {
  readonly status: TriggerMessageStatusEnumType;
};

export type FirmwareStatusEnumType =
  | "Downloaded"
  | "DownloadFailed"
  | "Downloading"
  | "DownloadScheduled"
  | "DownloadPaused"
  | "Idle"
  | "InstallationFailed"
  | "Installing"
  | "Installed"
  | "InstallRebooting"
  | "InstallScheduled"
  | "InstallVerificationFailed"
  | "InvalidSignature"
  | "SignatureVerified";

export type FirmwareStatusNotificationRequest = {
  readonly status:
    | "Downloaded"
    | "DownloadFailed"
    | "Downloading"
    | "Idle"
    | "InstallationFailed"
    | "Installing"
    | "Installed";
};

export type FirmwareStatusNotificationResponse = {
  readonly [key: string]: never;
};

export type FirmwareType = {
  readonly location: string;
  readonly retrieveDateTime: string;
  readonly installDateTime?: string;
  readonly signingCertificate: string;
  readonly signature: string;
};

export type GenericStatusEnumType = "Accepted" | "Rejected";

export type GetCompositeScheduleRequest = {
  readonly connectorId: number;
  readonly duration: number;
  readonly chargingRateUnit?: "A" | "W";
};

export type GetCompositeScheduleResponse = {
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
  readonly retries?: number;
  readonly retryInterval?: number;
  readonly startTime?: string;
  readonly stopTime?: string;
};

export type GetDiagnosticsResponse = {
  readonly fileName?: string;
};

export type GetInstalledCertificateIdsRequest = {
  readonly certificateType: CertificateUseEnumType;
};

export type GetInstalledCertificateIdsResponse = {
  readonly certificateHashData?: NonEmpty<CertificateHashDataType>;
  readonly status: GetInstalledCertificateStatusEnumType;
};

export type GetInstalledCertificateStatusEnumType = "Accepted" | "NotFound";

export type GetLocalListVersionRequest = {
  readonly [key: string]: never;
};

export type GetLocalListVersionResponse = {
  readonly listVersion: number;
};

export type GetLogRequest = {
  readonly log: LogParametersType;
  readonly logType: LogEnumType;
  readonly requestId: number;
  readonly retries?: number;
  readonly retryInterval?: number;
};

export type GetLogResponse = {
  readonly status: LogStatusEnumType;
  readonly filename?: string;
};

export type HashAlgorithmEnumType = "SHA256" | "SHA384" | "SHA512";

export type HeartbeatRequest = {
  readonly [key: string]: never;
};

export type HeartbeatResponse = {
  readonly currentTime: string;
};

export type InstallCertificateRequest = {
  readonly certificateType: CertificateUseEnumType;
  readonly certificate: string;
};

export type InstallCertificateResponse = {
  readonly status: InstallCertificateStatusEnumType;
};

export type InstallCertificateStatusEnumType = "Accepted" | "Failed" | "Rejected";

export type LogEnumType = "DiagnosticsLog" | "SecurityLog";

export type LogParametersType = {
  readonly remoteLocation: string;
  readonly oldestTimestamp?: string;
  readonly latestTimestamp?: string;
};

export type LogStatusEnumType = "Accepted" | "Rejected" | "AcceptedCanceled";

export type LogStatusNotificationRequest = {
  readonly status: UploadLogStatusEnumType;
  readonly requestId?: number;
};

export type LogStatusNotificationResponse = {
  readonly [key: string]: never;
};

export type MessageTriggerEnumType =
  | "BootNotification"
  | "LogStatusNotification"
  | "FirmwareStatusNotification"
  | "Heartbeat"
  | "MeterValues"
  | "SignChargePointCertificate"
  | "StatusNotification";

export type MeterValuesRequest = {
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
};

export type MeterValuesResponse = {
  readonly [key: string]: never;
};

export type RemoteStartTransactionRequest = {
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

export type SecurityEventNotificationRequest = {
  readonly type: string;
  readonly timestamp: string;
  readonly techInfo?: string;
};

export type SecurityEventNotificationResponse = {
  readonly [key: string]: never;
};

export type SendLocalListRequest = {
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
};

export type SendLocalListResponse = {
  readonly status: "Accepted" | "Failed" | "NotSupported" | "VersionMismatch";
};

export type SetChargingProfileRequest = {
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
};

export type SetChargingProfileResponse = {
  readonly status: "Accepted" | "Rejected" | "NotSupported";
};

export type SignCertificateRequest = {
  readonly csr: string;
};

export type SignCertificateResponse = {
  readonly status: GenericStatusEnumType;
};

export type SignedFirmwareStatusNotificationRequest = {
  readonly status: FirmwareStatusEnumType;
  readonly requestId?: number;
};

export type SignedFirmwareStatusNotificationResponse = {
  readonly [key: string]: never;
};

export type SignedUpdateFirmwareRequest = {
  readonly retries?: number;
  readonly retryInterval?: number;
  readonly requestId: number;
  readonly firmware: FirmwareType;
};

export type SignedUpdateFirmwareResponse = {
  readonly status: UpdateFirmwareStatusEnumType;
};

export type StartTransactionRequest = {
  readonly connectorId: number;
  readonly idTag: string;
  readonly meterStart: number;
  readonly reservationId?: number;
  readonly timestamp: string;
};

export type StartTransactionResponse = {
  readonly idTagInfo: {
    readonly expiryDate?: string;
    readonly parentIdTag?: string;
    readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
  };
  readonly transactionId: number;
};

export type StatusNotificationRequest = {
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
};

export type StatusNotificationResponse = {
  readonly [key: string]: never;
};

export type StopTransactionRequest = {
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
};

export type StopTransactionResponse = {
  readonly idTagInfo?: {
    readonly expiryDate?: string;
    readonly parentIdTag?: string;
    readonly status: "Accepted" | "Blocked" | "Expired" | "Invalid" | "ConcurrentTx";
  };
};

export type TriggerMessageRequest = {
  readonly requestedMessage:
    | "BootNotification"
    | "DiagnosticsStatusNotification"
    | "FirmwareStatusNotification"
    | "Heartbeat"
    | "MeterValues"
    | "StatusNotification";
  readonly connectorId?: number;
};

export type TriggerMessageResponse = {
  readonly status: "Accepted" | "Rejected" | "NotImplemented";
};

export type TriggerMessageStatusEnumType = "Accepted" | "Rejected" | "NotImplemented";

export type UnlockConnectorRequest = {
  readonly connectorId: number;
};

export type UnlockConnectorResponse = {
  readonly status: "Unlocked" | "UnlockFailed" | "NotSupported";
};

export type UpdateFirmwareRequest = {
  readonly location: string;
  readonly retries?: number;
  readonly retrieveDate: string;
  readonly retryInterval?: number;
};

export type UpdateFirmwareResponse = {
  readonly [key: string]: never;
};

export type UpdateFirmwareStatusEnumType =
  | "Accepted"
  | "Rejected"
  | "AcceptedCanceled"
  | "InvalidCertificate"
  | "RevokedCertificate";

export type UploadLogStatusEnumType =
  | "BadMessage"
  | "Idle"
  | "NotSupportedOperation"
  | "PermissionDenied"
  | "Uploaded"
  | "UploadFailure"
  | "Uploading";

export interface CallRequests {
  Authorize: AuthorizeRequest;
  BootNotification: BootNotificationRequest;
  CancelReservation: CancelReservationRequest;
  CertificateSigned: CertificateSignedRequest;
  ChangeAvailability: ChangeAvailabilityRequest;
  ChangeConfiguration: ChangeConfigurationRequest;
  ClearCache: ClearCacheRequest;
  ClearChargingProfile: ClearChargingProfileRequest;
  DataTransfer: DataTransferRequest;
  DeleteCertificate: DeleteCertificateRequest;
  DiagnosticsStatusNotification: DiagnosticsStatusNotificationRequest;
  ExtendedTriggerMessage: ExtendedTriggerMessageRequest;
  FirmwareStatusNotification: FirmwareStatusNotificationRequest;
  GetCompositeSchedule: GetCompositeScheduleRequest;
  GetConfiguration: GetConfigurationRequest;
  GetDiagnostics: GetDiagnosticsRequest;
  GetInstalledCertificateIds: GetInstalledCertificateIdsRequest;
  GetLocalListVersion: GetLocalListVersionRequest;
  GetLog: GetLogRequest;
  Heartbeat: HeartbeatRequest;
  InstallCertificate: InstallCertificateRequest;
  LogStatusNotification: LogStatusNotificationRequest;
  MeterValues: MeterValuesRequest;
  RemoteStartTransaction: RemoteStartTransactionRequest;
  RemoteStopTransaction: RemoteStopTransactionRequest;
  ReserveNow: ReserveNowRequest;
  Reset: ResetRequest;
  SecurityEventNotification: SecurityEventNotificationRequest;
  SendLocalList: SendLocalListRequest;
  SetChargingProfile: SetChargingProfileRequest;
  SignCertificate: SignCertificateRequest;
  SignedFirmwareStatusNotification: SignedFirmwareStatusNotificationRequest;
  SignedUpdateFirmware: SignedUpdateFirmwareRequest;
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
  CertificateSigned: CertificateSignedResponse;
  ChangeAvailability: ChangeAvailabilityResponse;
  ChangeConfiguration: ChangeConfigurationResponse;
  ClearCache: ClearCacheResponse;
  ClearChargingProfile: ClearChargingProfileResponse;
  DataTransfer: DataTransferResponse;
  DeleteCertificate: DeleteCertificateResponse;
  DiagnosticsStatusNotification: DiagnosticsStatusNotificationResponse;
  ExtendedTriggerMessage: ExtendedTriggerMessageResponse;
  FirmwareStatusNotification: FirmwareStatusNotificationResponse;
  GetCompositeSchedule: GetCompositeScheduleResponse;
  GetConfiguration: GetConfigurationResponse;
  GetDiagnostics: GetDiagnosticsResponse;
  GetInstalledCertificateIds: GetInstalledCertificateIdsResponse;
  GetLocalListVersion: GetLocalListVersionResponse;
  GetLog: GetLogResponse;
  Heartbeat: HeartbeatResponse;
  InstallCertificate: InstallCertificateResponse;
  LogStatusNotification: LogStatusNotificationResponse;
  MeterValues: MeterValuesResponse;
  RemoteStartTransaction: RemoteStartTransactionResponse;
  RemoteStopTransaction: RemoteStopTransactionResponse;
  ReserveNow: ReserveNowResponse;
  Reset: ResetResponse;
  SecurityEventNotification: SecurityEventNotificationResponse;
  SendLocalList: SendLocalListResponse;
  SetChargingProfile: SetChargingProfileResponse;
  SignCertificate: SignCertificateResponse;
  SignedFirmwareStatusNotification: SignedFirmwareStatusNotificationResponse;
  SignedUpdateFirmware: SignedUpdateFirmwareResponse;
  StartTransaction: StartTransactionResponse;
  StatusNotification: StatusNotificationResponse;
  StopTransaction: StopTransactionResponse;
  TriggerMessage: TriggerMessageResponse;
  UnlockConnector: UnlockConnectorResponse;
  UpdateFirmware: UpdateFirmwareResponse;
}

export type SendPayloads = Record<never, never>;

/** A list of `minItems` 1. */
type NonEmpty<T> = readonly [T, ...T[]];
