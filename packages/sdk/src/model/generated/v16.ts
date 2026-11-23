// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 1.6
// edition: 2
// archiveSha256: 2a1d80284ca60449e85951fc55bc0538b5d45bd6f97c6d9228745acacb52c11b
// supplement: security-whitepaper Edition 4
// supplementArchiveSha256: 158b883e8ee712fd80fad3610b69fad355f7831d7a0ccdd996ce6b5452ce6859
// schemaManifestSha256: 22e6baaa48fa3e5974a899bca61e40cb5370ce04eb4ac76abdb7d178ec236093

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

export interface CertificateHashDataType {
  readonly hashAlgorithm: HashAlgorithmEnumType;
  readonly issuerNameHash: string;
  readonly issuerKeyHash: string;
  readonly serialNumber: string;
}

export interface CertificateSignedRequest {
  readonly certificateChain: string;
}

export interface CertificateSignedResponse {
  readonly status: CertificateSignedStatusEnumType;
}

export type CertificateSignedStatusEnumType = "Accepted" | "Rejected";

export type CertificateUseEnumType = "CentralSystemRootCertificate" | "ManufacturerRootCertificate";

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

export interface DeleteCertificateRequest {
  readonly certificateHashData: CertificateHashDataType;
}

export interface DeleteCertificateResponse {
  readonly status: DeleteCertificateStatusEnumType;
}

export type DeleteCertificateStatusEnumType = "Accepted" | "Failed" | "NotFound";

export interface DiagnosticsStatusNotificationRequest {
  readonly status: "Idle" | "Uploaded" | "UploadFailed" | "Uploading";
}

export interface DiagnosticsStatusNotificationResponse {
  readonly [key: string]: never;
}

export interface ExtendedTriggerMessageRequest {
  readonly requestedMessage: MessageTriggerEnumType;
  readonly connectorId?: number;
}

export interface ExtendedTriggerMessageResponse {
  readonly status: TriggerMessageStatusEnumType;
}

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

export interface FirmwareType {
  readonly location: string;
  readonly retrieveDateTime: string;
  readonly installDateTime?: string;
  readonly signingCertificate: string;
  readonly signature: string;
}

export type GenericStatusEnumType = "Accepted" | "Rejected";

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

export interface GetInstalledCertificateIdsRequest {
  readonly certificateType: CertificateUseEnumType;
}

export interface GetInstalledCertificateIdsResponse {
  readonly certificateHashData?: readonly CertificateHashDataType[];
  readonly status: GetInstalledCertificateStatusEnumType;
}

export type GetInstalledCertificateStatusEnumType = "Accepted" | "NotFound";

export interface GetLocalListVersionRequest {
  readonly [key: string]: never;
}

export interface GetLocalListVersionResponse {
  readonly listVersion: number;
}

export interface GetLogRequest {
  readonly log: LogParametersType;
  readonly logType: LogEnumType;
  readonly requestId: number;
  readonly retries?: number;
  readonly retryInterval?: number;
}

export interface GetLogResponse {
  readonly status: LogStatusEnumType;
  readonly filename?: string;
}

export type HashAlgorithmEnumType = "SHA256" | "SHA384" | "SHA512";

export interface HeartbeatRequest {
  readonly [key: string]: never;
}

export interface HeartbeatResponse {
  readonly currentTime: string;
}

export interface InstallCertificateRequest {
  readonly certificateType: CertificateUseEnumType;
  readonly certificate: string;
}

export interface InstallCertificateResponse {
  readonly status: InstallCertificateStatusEnumType;
}

export type InstallCertificateStatusEnumType = "Accepted" | "Failed" | "Rejected";

export type LogEnumType = "DiagnosticsLog" | "SecurityLog";

export interface LogParametersType {
  readonly remoteLocation: string;
  readonly oldestTimestamp?: string;
  readonly latestTimestamp?: string;
}

export type LogStatusEnumType = "Accepted" | "Rejected" | "AcceptedCanceled";

export interface LogStatusNotificationRequest {
  readonly status: UploadLogStatusEnumType;
  readonly requestId?: number;
}

export interface LogStatusNotificationResponse {
  readonly [key: string]: never;
}

export type MessageTriggerEnumType =
  | "BootNotification"
  | "LogStatusNotification"
  | "FirmwareStatusNotification"
  | "Heartbeat"
  | "MeterValues"
  | "SignChargePointCertificate"
  | "StatusNotification";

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

export interface SecurityEventNotificationRequest {
  readonly type: string;
  readonly timestamp: string;
  readonly techInfo?: string;
}

export interface SecurityEventNotificationResponse {
  readonly [key: string]: never;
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

export interface SignCertificateRequest {
  readonly csr: string;
}

export interface SignCertificateResponse {
  readonly status: GenericStatusEnumType;
}

export interface SignedFirmwareStatusNotificationRequest {
  readonly status: FirmwareStatusEnumType;
  readonly requestId?: number;
}

export interface SignedFirmwareStatusNotificationResponse {
  readonly [key: string]: never;
}

export interface SignedUpdateFirmwareRequest {
  readonly retries?: number;
  readonly retryInterval?: number;
  readonly requestId: number;
  readonly firmware: FirmwareType;
}

export interface SignedUpdateFirmwareResponse {
  readonly status: UpdateFirmwareStatusEnumType;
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

export type TriggerMessageStatusEnumType = "Accepted" | "Rejected" | "NotImplemented";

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
