// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 2.0.1
// edition: 4
// archiveSha256: b9d4f2aa7a8064662b5bf68108b73dd91dc6279bcdb6033fed1bd31563c98109
// schemaManifestSha256: 64b6644dd1c964785dfacbbba4fc62389becec6b353c310af18229b8621cac26

export type ACChargingParametersType = {
  readonly customData?: CustomDataType;
  readonly energyAmount: number;
  readonly evMinCurrent: number;
  readonly evMaxCurrent: number;
  readonly evMaxVoltage: number;
};

export type APNAuthenticationEnumType = "CHAP" | "NONE" | "PAP" | "AUTO";

export type APNType = {
  readonly customData?: CustomDataType;
  readonly apn: string;
  readonly apnUserName?: string;
  readonly apnPassword?: string;
  readonly simPin?: number;
  readonly preferredNetwork?: string;
  readonly useOnlyPreferredNetwork?: boolean;
  readonly apnAuthentication: APNAuthenticationEnumType;
};

export type AdditionalInfoType = {
  readonly customData?: CustomDataType;
  readonly additionalIdToken: string;
  readonly type: string;
};

export type AttributeEnumType = "Actual" | "Target" | "MinSet" | "MaxSet";

export type AuthorizationData = {
  readonly customData?: CustomDataType;
  readonly idToken: IdTokenType;
  readonly idTokenInfo?: IdTokenInfoType;
};

export type AuthorizationStatusEnumType =
  | "Accepted"
  | "Blocked"
  | "ConcurrentTx"
  | "Expired"
  | "Invalid"
  | "NoCredit"
  | "NotAllowedTypeEVSE"
  | "NotAtThisLocation"
  | "NotAtThisTime"
  | "Unknown";

export type AuthorizeCertificateStatusEnumType =
  | "Accepted"
  | "SignatureError"
  | "CertificateExpired"
  | "CertificateRevoked"
  | "NoCertificateAvailable"
  | "CertChainError"
  | "ContractCancelled";

export type AuthorizeRequest = {
  readonly customData?: CustomDataType;
  readonly idToken: IdTokenType;
  readonly certificate?: string;
  readonly iso15118CertificateHashData?: NonEmpty<OCSPRequestDataType>;
};

export type AuthorizeResponse = {
  readonly customData?: CustomDataType;
  readonly idTokenInfo: IdTokenInfoType;
  readonly certificateStatus?: AuthorizeCertificateStatusEnumType;
};

export type BootNotificationRequest = {
  readonly customData?: CustomDataType;
  readonly chargingStation: ChargingStationType;
  readonly reason: BootReasonEnumType;
};

export type BootNotificationResponse = {
  readonly customData?: CustomDataType;
  readonly currentTime: string;
  readonly interval: number;
  readonly status: RegistrationStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type BootReasonEnumType =
  | "ApplicationReset"
  | "FirmwareUpdate"
  | "LocalReset"
  | "PowerUp"
  | "RemoteReset"
  | "ScheduledReset"
  | "Triggered"
  | "Unknown"
  | "Watchdog";

export type CancelReservationRequest = {
  readonly customData?: CustomDataType;
  readonly reservationId: number;
};

export type CancelReservationResponse = {
  readonly customData?: CustomDataType;
  readonly status: CancelReservationStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type CancelReservationStatusEnumType = "Accepted" | "Rejected";

export type CertificateActionEnumType = "Install" | "Update";

export type CertificateHashDataChainType = {
  readonly customData?: CustomDataType;
  readonly certificateHashData: CertificateHashDataType;
  readonly certificateType: GetCertificateIdUseEnumType;
  readonly childCertificateHashData?: NonEmpty<CertificateHashDataType>;
};

export type CertificateHashDataType = {
  readonly customData?: CustomDataType;
  readonly hashAlgorithm: HashAlgorithmEnumType;
  readonly issuerNameHash: string;
  readonly issuerKeyHash: string;
  readonly serialNumber: string;
};

export type CertificateSignedRequest = {
  readonly customData?: CustomDataType;
  readonly certificateChain: string;
  readonly certificateType?: CertificateSigningUseEnumType;
};

export type CertificateSignedResponse = {
  readonly customData?: CustomDataType;
  readonly status: CertificateSignedStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type CertificateSignedStatusEnumType = "Accepted" | "Rejected";

export type CertificateSigningUseEnumType = "ChargingStationCertificate" | "V2GCertificate";

export type ChangeAvailabilityRequest = {
  readonly customData?: CustomDataType;
  readonly evse?: EVSEType;
  readonly operationalStatus: OperationalStatusEnumType;
};

export type ChangeAvailabilityResponse = {
  readonly customData?: CustomDataType;
  readonly status: ChangeAvailabilityStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type ChangeAvailabilityStatusEnumType = "Accepted" | "Rejected" | "Scheduled";

export type ChargingLimitSourceEnumType = "EMS" | "Other" | "SO" | "CSO";

export type ChargingLimitType = {
  readonly customData?: CustomDataType;
  readonly chargingLimitSource: ChargingLimitSourceEnumType;
  readonly isGridCritical?: boolean;
};

export type ChargingNeedsType = {
  readonly customData?: CustomDataType;
  readonly acChargingParameters?: ACChargingParametersType;
  readonly dcChargingParameters?: DCChargingParametersType;
  readonly requestedEnergyTransfer: EnergyTransferModeEnumType;
  readonly departureTime?: string;
};

export type ChargingProfileCriterionType = {
  readonly customData?: CustomDataType;
  readonly chargingProfilePurpose?: ChargingProfilePurposeEnumType;
  readonly stackLevel?: number;
  readonly chargingProfileId?: NonEmpty<number>;
  readonly chargingLimitSource?: NonEmpty<ChargingLimitSourceEnumType>;
};

export type ChargingProfileKindEnumType = "Absolute" | "Recurring" | "Relative";

export type ChargingProfilePurposeEnumType =
  | "ChargingStationExternalConstraints"
  | "ChargingStationMaxProfile"
  | "TxDefaultProfile"
  | "TxProfile";

export type ChargingProfileStatusEnumType = "Accepted" | "Rejected";

export type ChargingProfileType = {
  readonly customData?: CustomDataType;
  readonly id: number;
  readonly stackLevel: number;
  readonly chargingProfilePurpose: ChargingProfilePurposeEnumType;
  readonly chargingProfileKind: ChargingProfileKindEnumType;
  readonly recurrencyKind?: RecurrencyKindEnumType;
  readonly validFrom?: string;
  readonly validTo?: string;
  readonly chargingSchedule: NonEmpty<ChargingScheduleType>;
  readonly transactionId?: string;
};

export type ChargingRateUnitEnumType = "W" | "A";

export type ChargingSchedulePeriodType = {
  readonly customData?: CustomDataType;
  readonly startPeriod: number;
  readonly limit: number;
  readonly numberPhases?: number;
  readonly phaseToUse?: number;
};

export type ChargingScheduleType = {
  readonly customData?: CustomDataType;
  readonly id: number;
  readonly startSchedule?: string;
  readonly duration?: number;
  readonly chargingRateUnit: ChargingRateUnitEnumType;
  readonly chargingSchedulePeriod: NonEmpty<ChargingSchedulePeriodType>;
  readonly minChargingRate?: number;
  readonly salesTariff?: SalesTariffType;
};

export type ChargingStateEnumType =
  | "Charging"
  | "EVConnected"
  | "SuspendedEV"
  | "SuspendedEVSE"
  | "Idle";

export type ChargingStationType = {
  readonly customData?: CustomDataType;
  readonly serialNumber?: string;
  readonly model: string;
  readonly modem?: ModemType;
  readonly vendorName: string;
  readonly firmwareVersion?: string;
};

export type ClearCacheRequest = {
  readonly customData?: CustomDataType;
};

export type ClearCacheResponse = {
  readonly customData?: CustomDataType;
  readonly status: ClearCacheStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type ClearCacheStatusEnumType = "Accepted" | "Rejected";

export type ClearChargingProfileRequest = {
  readonly customData?: CustomDataType;
  readonly chargingProfileId?: number;
  readonly chargingProfileCriteria?: ClearChargingProfileType;
};

export type ClearChargingProfileResponse = {
  readonly customData?: CustomDataType;
  readonly status: ClearChargingProfileStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type ClearChargingProfileStatusEnumType = "Accepted" | "Unknown";

export type ClearChargingProfileType = {
  readonly customData?: CustomDataType;
  readonly evseId?: number;
  readonly chargingProfilePurpose?: ChargingProfilePurposeEnumType;
  readonly stackLevel?: number;
};

export type ClearDisplayMessageRequest = {
  readonly customData?: CustomDataType;
  readonly id: number;
};

export type ClearDisplayMessageResponse = {
  readonly customData?: CustomDataType;
  readonly status: ClearMessageStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type ClearMessageStatusEnumType = "Accepted" | "Unknown";

export type ClearMonitoringResultType = {
  readonly customData?: CustomDataType;
  readonly status: ClearMonitoringStatusEnumType;
  readonly id: number;
  readonly statusInfo?: StatusInfoType;
};

export type ClearMonitoringStatusEnumType = "Accepted" | "Rejected" | "NotFound";

export type ClearVariableMonitoringRequest = {
  readonly customData?: CustomDataType;
  readonly id: NonEmpty<number>;
};

export type ClearVariableMonitoringResponse = {
  readonly customData?: CustomDataType;
  readonly clearMonitoringResult: NonEmpty<ClearMonitoringResultType>;
};

export type ClearedChargingLimitRequest = {
  readonly customData?: CustomDataType;
  readonly chargingLimitSource: ChargingLimitSourceEnumType;
  readonly evseId?: number;
};

export type ClearedChargingLimitResponse = {
  readonly customData?: CustomDataType;
};

export type ComponentCriterionEnumType = "Active" | "Available" | "Enabled" | "Problem";

export type ComponentType = {
  readonly customData?: CustomDataType;
  readonly evse?: EVSEType;
  readonly name: string;
  readonly instance?: string;
};

export type ComponentVariableType = {
  readonly customData?: CustomDataType;
  readonly component: ComponentType;
  readonly variable?: VariableType;
};

export type CompositeScheduleType = {
  readonly customData?: CustomDataType;
  readonly chargingSchedulePeriod: NonEmpty<ChargingSchedulePeriodType>;
  readonly evseId: number;
  readonly duration: number;
  readonly scheduleStart: string;
  readonly chargingRateUnit: ChargingRateUnitEnumType;
};

export type ConnectorEnumType =
  | "cCCS1"
  | "cCCS2"
  | "cG105"
  | "cTesla"
  | "cType1"
  | "cType2"
  | "s309-1P-16A"
  | "s309-1P-32A"
  | "s309-3P-16A"
  | "s309-3P-32A"
  | "sBS1361"
  | "sCEE-7-7"
  | "sType2"
  | "sType3"
  | "Other1PhMax16A"
  | "Other1PhOver16A"
  | "Other3Ph"
  | "Pan"
  | "wInductive"
  | "wResonant"
  | "Undetermined"
  | "Unknown";

export type ConnectorStatusEnumType =
  | "Available"
  | "Occupied"
  | "Reserved"
  | "Unavailable"
  | "Faulted";

export type ConsumptionCostType = {
  readonly customData?: CustomDataType;
  readonly startValue: number;
  readonly cost: NonEmpty<CostType>;
};

export type CostKindEnumType =
  | "CarbonDioxideEmission"
  | "RelativePricePercentage"
  | "RenewableGenerationPercentage";

export type CostType = {
  readonly customData?: CustomDataType;
  readonly costKind: CostKindEnumType;
  readonly amount: number;
  readonly amountMultiplier?: number;
};

export type CostUpdatedRequest = {
  readonly customData?: CustomDataType;
  readonly totalCost: number;
  readonly transactionId: string;
};

export type CostUpdatedResponse = {
  readonly customData?: CustomDataType;
};

export type CustomDataType = {
  readonly vendorId: string;
  readonly [key: string]: unknown;
};

export type CustomerInformationRequest = {
  readonly customData?: CustomDataType;
  readonly customerCertificate?: CertificateHashDataType;
  readonly idToken?: IdTokenType;
  readonly requestId: number;
  readonly report: boolean;
  readonly clear: boolean;
  readonly customerIdentifier?: string;
};

export type CustomerInformationResponse = {
  readonly customData?: CustomDataType;
  readonly status: CustomerInformationStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type CustomerInformationStatusEnumType = "Accepted" | "Rejected" | "Invalid";

export type DCChargingParametersType = {
  readonly customData?: CustomDataType;
  readonly evMaxCurrent: number;
  readonly evMaxVoltage: number;
  readonly energyAmount?: number;
  readonly evMaxPower?: number;
  readonly stateOfCharge?: number;
  readonly evEnergyCapacity?: number;
  readonly fullSoC?: number;
  readonly bulkSoC?: number;
};

export type DataEnumType =
  | "string"
  | "decimal"
  | "integer"
  | "dateTime"
  | "boolean"
  | "OptionList"
  | "SequenceList"
  | "MemberList";

export type DataTransferRequest = {
  readonly customData?: CustomDataType;
  readonly messageId?: string;
  readonly data?: unknown;
  readonly vendorId: string;
};

export type DataTransferResponse = {
  readonly customData?: CustomDataType;
  readonly status: DataTransferStatusEnumType;
  readonly statusInfo?: StatusInfoType;
  readonly data?: unknown;
};

export type DataTransferStatusEnumType =
  | "Accepted"
  | "Rejected"
  | "UnknownMessageId"
  | "UnknownVendorId";

export type DeleteCertificateRequest = {
  readonly customData?: CustomDataType;
  readonly certificateHashData: CertificateHashDataType;
};

export type DeleteCertificateResponse = {
  readonly customData?: CustomDataType;
  readonly status: DeleteCertificateStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type DeleteCertificateStatusEnumType = "Accepted" | "Failed" | "NotFound";

export type DisplayMessageStatusEnumType =
  | "Accepted"
  | "NotSupportedMessageFormat"
  | "Rejected"
  | "NotSupportedPriority"
  | "NotSupportedState"
  | "UnknownTransaction";

export type EVSEType = {
  readonly customData?: CustomDataType;
  readonly id: number;
  readonly connectorId?: number;
};

export type EnergyTransferModeEnumType =
  | "DC"
  | "AC_single_phase"
  | "AC_two_phase"
  | "AC_three_phase";

export type EventDataType = {
  readonly customData?: CustomDataType;
  readonly eventId: number;
  readonly timestamp: string;
  readonly trigger: EventTriggerEnumType;
  readonly cause?: number;
  readonly actualValue: string;
  readonly techCode?: string;
  readonly techInfo?: string;
  readonly cleared?: boolean;
  readonly transactionId?: string;
  readonly component: ComponentType;
  readonly variableMonitoringId?: number;
  readonly eventNotificationType: EventNotificationEnumType;
  readonly variable: VariableType;
};

export type EventNotificationEnumType =
  | "HardWiredNotification"
  | "HardWiredMonitor"
  | "PreconfiguredMonitor"
  | "CustomMonitor";

export type EventTriggerEnumType = "Alerting" | "Delta" | "Periodic";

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
  readonly customData?: CustomDataType;
  readonly status: FirmwareStatusEnumType;
  readonly requestId?: number;
};

export type FirmwareStatusNotificationResponse = {
  readonly customData?: CustomDataType;
};

export type FirmwareType = {
  readonly customData?: CustomDataType;
  readonly location: string;
  readonly retrieveDateTime: string;
  readonly installDateTime?: string;
  readonly signingCertificate?: string;
  readonly signature?: string;
};

export type GenericDeviceModelStatusEnumType =
  | "Accepted"
  | "Rejected"
  | "NotSupported"
  | "EmptyResultSet";

export type GenericStatusEnumType = "Accepted" | "Rejected";

export type Get15118EVCertificateRequest = {
  readonly customData?: CustomDataType;
  readonly iso15118SchemaVersion: string;
  readonly action: CertificateActionEnumType;
  readonly exiRequest: string;
};

export type Get15118EVCertificateResponse = {
  readonly customData?: CustomDataType;
  readonly status: Iso15118EVCertificateStatusEnumType;
  readonly statusInfo?: StatusInfoType;
  readonly exiResponse: string;
};

export type GetBaseReportRequest = {
  readonly customData?: CustomDataType;
  readonly requestId: number;
  readonly reportBase: ReportBaseEnumType;
};

export type GetBaseReportResponse = {
  readonly customData?: CustomDataType;
  readonly status: GenericDeviceModelStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type GetCertificateIdUseEnumType =
  | "V2GRootCertificate"
  | "MORootCertificate"
  | "CSMSRootCertificate"
  | "V2GCertificateChain"
  | "ManufacturerRootCertificate";

export type GetCertificateStatusEnumType = "Accepted" | "Failed";

export type GetCertificateStatusRequest = {
  readonly customData?: CustomDataType;
  readonly ocspRequestData: OCSPRequestDataType;
};

export type GetCertificateStatusResponse = {
  readonly customData?: CustomDataType;
  readonly status: GetCertificateStatusEnumType;
  readonly statusInfo?: StatusInfoType;
  readonly ocspResult?: string;
};

export type GetChargingProfileStatusEnumType = "Accepted" | "NoProfiles";

export type GetChargingProfilesRequest = {
  readonly customData?: CustomDataType;
  readonly requestId: number;
  readonly evseId?: number;
  readonly chargingProfile: ChargingProfileCriterionType;
};

export type GetChargingProfilesResponse = {
  readonly customData?: CustomDataType;
  readonly status: GetChargingProfileStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type GetCompositeScheduleRequest = {
  readonly customData?: CustomDataType;
  readonly duration: number;
  readonly chargingRateUnit?: ChargingRateUnitEnumType;
  readonly evseId: number;
};

export type GetCompositeScheduleResponse = {
  readonly customData?: CustomDataType;
  readonly status: GenericStatusEnumType;
  readonly statusInfo?: StatusInfoType;
  readonly schedule?: CompositeScheduleType;
};

export type GetDisplayMessagesRequest = {
  readonly customData?: CustomDataType;
  readonly id?: NonEmpty<number>;
  readonly requestId: number;
  readonly priority?: MessagePriorityEnumType;
  readonly state?: MessageStateEnumType;
};

export type GetDisplayMessagesResponse = {
  readonly customData?: CustomDataType;
  readonly status: GetDisplayMessagesStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type GetDisplayMessagesStatusEnumType = "Accepted" | "Unknown";

export type GetInstalledCertificateIdsRequest = {
  readonly customData?: CustomDataType;
  readonly certificateType?: NonEmpty<GetCertificateIdUseEnumType>;
};

export type GetInstalledCertificateIdsResponse = {
  readonly customData?: CustomDataType;
  readonly status: GetInstalledCertificateStatusEnumType;
  readonly statusInfo?: StatusInfoType;
  readonly certificateHashDataChain?: NonEmpty<CertificateHashDataChainType>;
};

export type GetInstalledCertificateStatusEnumType = "Accepted" | "NotFound";

export type GetLocalListVersionRequest = {
  readonly customData?: CustomDataType;
};

export type GetLocalListVersionResponse = {
  readonly customData?: CustomDataType;
  readonly versionNumber: number;
};

export type GetLogRequest = {
  readonly customData?: CustomDataType;
  readonly log: LogParametersType;
  readonly logType: LogEnumType;
  readonly requestId: number;
  readonly retries?: number;
  readonly retryInterval?: number;
};

export type GetLogResponse = {
  readonly customData?: CustomDataType;
  readonly status: LogStatusEnumType;
  readonly statusInfo?: StatusInfoType;
  readonly filename?: string;
};

export type GetMonitoringReportRequest = {
  readonly customData?: CustomDataType;
  readonly componentVariable?: NonEmpty<ComponentVariableType>;
  readonly requestId: number;
  readonly monitoringCriteria?: NonEmpty<MonitoringCriterionEnumType>;
};

export type GetMonitoringReportResponse = {
  readonly customData?: CustomDataType;
  readonly status: GenericDeviceModelStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type GetReportRequest = {
  readonly customData?: CustomDataType;
  readonly componentVariable?: NonEmpty<ComponentVariableType>;
  readonly requestId: number;
  readonly componentCriteria?: NonEmpty<ComponentCriterionEnumType>;
};

export type GetReportResponse = {
  readonly customData?: CustomDataType;
  readonly status: GenericDeviceModelStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type GetTransactionStatusRequest = {
  readonly customData?: CustomDataType;
  readonly transactionId?: string;
};

export type GetTransactionStatusResponse = {
  readonly customData?: CustomDataType;
  readonly ongoingIndicator?: boolean;
  readonly messagesInQueue: boolean;
};

export type GetVariableDataType = {
  readonly customData?: CustomDataType;
  readonly attributeType?: AttributeEnumType;
  readonly component: ComponentType;
  readonly variable: VariableType;
};

export type GetVariableResultType = {
  readonly customData?: CustomDataType;
  readonly attributeStatusInfo?: StatusInfoType;
  readonly attributeStatus: GetVariableStatusEnumType;
  readonly attributeType?: AttributeEnumType;
  readonly attributeValue?: string;
  readonly component: ComponentType;
  readonly variable: VariableType;
};

export type GetVariableStatusEnumType =
  | "Accepted"
  | "Rejected"
  | "UnknownComponent"
  | "UnknownVariable"
  | "NotSupportedAttributeType";

export type GetVariablesRequest = {
  readonly customData?: CustomDataType;
  readonly getVariableData: NonEmpty<GetVariableDataType>;
};

export type GetVariablesResponse = {
  readonly customData?: CustomDataType;
  readonly getVariableResult: NonEmpty<GetVariableResultType>;
};

export type HashAlgorithmEnumType = "SHA256" | "SHA384" | "SHA512";

export type HeartbeatRequest = {
  readonly customData?: CustomDataType;
};

export type HeartbeatResponse = {
  readonly customData?: CustomDataType;
  readonly currentTime: string;
};

export type IdTokenEnumType =
  | "Central"
  | "eMAID"
  | "ISO14443"
  | "ISO15693"
  | "KeyCode"
  | "Local"
  | "MacAddress"
  | "NoAuthorization";

export type IdTokenInfoType = {
  readonly customData?: CustomDataType;
  readonly status: AuthorizationStatusEnumType;
  readonly cacheExpiryDateTime?: string;
  readonly chargingPriority?: number;
  readonly language1?: string;
  readonly evseId?: NonEmpty<number>;
  readonly groupIdToken?: IdTokenType;
  readonly language2?: string;
  readonly personalMessage?: MessageContentType;
};

export type IdTokenType = {
  readonly customData?: CustomDataType;
  readonly additionalInfo?: NonEmpty<AdditionalInfoType>;
  readonly idToken: string;
  readonly type: IdTokenEnumType;
};

export type InstallCertificateRequest = {
  readonly customData?: CustomDataType;
  readonly certificateType: InstallCertificateUseEnumType;
  readonly certificate: string;
};

export type InstallCertificateResponse = {
  readonly customData?: CustomDataType;
  readonly status: InstallCertificateStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type InstallCertificateStatusEnumType = "Accepted" | "Rejected" | "Failed";

export type InstallCertificateUseEnumType =
  | "V2GRootCertificate"
  | "MORootCertificate"
  | "CSMSRootCertificate"
  | "ManufacturerRootCertificate";

export type Iso15118EVCertificateStatusEnumType = "Accepted" | "Failed";

export type LocationEnumType = "Body" | "Cable" | "EV" | "Inlet" | "Outlet";

export type LogEnumType = "DiagnosticsLog" | "SecurityLog";

export type LogParametersType = {
  readonly customData?: CustomDataType;
  readonly remoteLocation: string;
  readonly oldestTimestamp?: string;
  readonly latestTimestamp?: string;
};

export type LogStatusEnumType = "Accepted" | "Rejected" | "AcceptedCanceled";

export type LogStatusNotificationRequest = {
  readonly customData?: CustomDataType;
  readonly status: UploadLogStatusEnumType;
  readonly requestId?: number;
};

export type LogStatusNotificationResponse = {
  readonly customData?: CustomDataType;
};

export type MeasurandEnumType =
  | "Current.Export"
  | "Current.Import"
  | "Current.Offered"
  | "Energy.Active.Export.Register"
  | "Energy.Active.Import.Register"
  | "Energy.Reactive.Export.Register"
  | "Energy.Reactive.Import.Register"
  | "Energy.Active.Export.Interval"
  | "Energy.Active.Import.Interval"
  | "Energy.Active.Net"
  | "Energy.Reactive.Export.Interval"
  | "Energy.Reactive.Import.Interval"
  | "Energy.Reactive.Net"
  | "Energy.Apparent.Net"
  | "Energy.Apparent.Import"
  | "Energy.Apparent.Export"
  | "Frequency"
  | "Power.Active.Export"
  | "Power.Active.Import"
  | "Power.Factor"
  | "Power.Offered"
  | "Power.Reactive.Export"
  | "Power.Reactive.Import"
  | "SoC"
  | "Voltage";

export type MessageContentType = {
  readonly customData?: CustomDataType;
  readonly format: MessageFormatEnumType;
  readonly language?: string;
  readonly content: string;
};

export type MessageFormatEnumType = "ASCII" | "HTML" | "URI" | "UTF8";

export type MessageInfoType = {
  readonly customData?: CustomDataType;
  readonly display?: ComponentType;
  readonly id: number;
  readonly priority: MessagePriorityEnumType;
  readonly state?: MessageStateEnumType;
  readonly startDateTime?: string;
  readonly endDateTime?: string;
  readonly transactionId?: string;
  readonly message: MessageContentType;
};

export type MessagePriorityEnumType = "AlwaysFront" | "InFront" | "NormalCycle";

export type MessageStateEnumType = "Charging" | "Faulted" | "Idle" | "Unavailable";

export type MessageTriggerEnumType =
  | "BootNotification"
  | "LogStatusNotification"
  | "FirmwareStatusNotification"
  | "Heartbeat"
  | "MeterValues"
  | "SignChargingStationCertificate"
  | "SignV2GCertificate"
  | "StatusNotification"
  | "TransactionEvent"
  | "SignCombinedCertificate"
  | "PublishFirmwareStatusNotification";

export type MeterValueType = {
  readonly customData?: CustomDataType;
  readonly sampledValue: NonEmpty<SampledValueType>;
  readonly timestamp: string;
};

export type MeterValuesRequest = {
  readonly customData?: CustomDataType;
  readonly evseId: number;
  readonly meterValue: NonEmpty<MeterValueType>;
};

export type MeterValuesResponse = {
  readonly customData?: CustomDataType;
};

export type ModemType = {
  readonly customData?: CustomDataType;
  readonly iccid?: string;
  readonly imsi?: string;
};

export type MonitorEnumType =
  | "UpperThreshold"
  | "LowerThreshold"
  | "Delta"
  | "Periodic"
  | "PeriodicClockAligned";

export type MonitoringBaseEnumType = "All" | "FactoryDefault" | "HardWiredOnly";

export type MonitoringCriterionEnumType =
  | "ThresholdMonitoring"
  | "DeltaMonitoring"
  | "PeriodicMonitoring";

export type MonitoringDataType = {
  readonly customData?: CustomDataType;
  readonly component: ComponentType;
  readonly variable: VariableType;
  readonly variableMonitoring: NonEmpty<VariableMonitoringType>;
};

export type MutabilityEnumType = "ReadOnly" | "WriteOnly" | "ReadWrite";

export type NetworkConnectionProfileType = {
  readonly customData?: CustomDataType;
  readonly apn?: APNType;
  readonly ocppVersion: OCPPVersionEnumType;
  readonly ocppTransport: OCPPTransportEnumType;
  readonly ocppCsmsUrl: string;
  readonly messageTimeout: number;
  readonly securityProfile: number;
  readonly ocppInterface: OCPPInterfaceEnumType;
  readonly vpn?: VPNType;
};

export type NotifyChargingLimitRequest = {
  readonly customData?: CustomDataType;
  readonly chargingSchedule?: NonEmpty<ChargingScheduleType>;
  readonly evseId?: number;
  readonly chargingLimit: ChargingLimitType;
};

export type NotifyChargingLimitResponse = {
  readonly customData?: CustomDataType;
};

export type NotifyCustomerInformationRequest = {
  readonly customData?: CustomDataType;
  readonly data: string;
  readonly tbc?: boolean;
  readonly seqNo: number;
  readonly generatedAt: string;
  readonly requestId: number;
};

export type NotifyCustomerInformationResponse = {
  readonly customData?: CustomDataType;
};

export type NotifyDisplayMessagesRequest = {
  readonly customData?: CustomDataType;
  readonly messageInfo?: NonEmpty<MessageInfoType>;
  readonly requestId: number;
  readonly tbc?: boolean;
};

export type NotifyDisplayMessagesResponse = {
  readonly customData?: CustomDataType;
};

export type NotifyEVChargingNeedsRequest = {
  readonly customData?: CustomDataType;
  readonly maxScheduleTuples?: number;
  readonly chargingNeeds: ChargingNeedsType;
  readonly evseId: number;
};

export type NotifyEVChargingNeedsResponse = {
  readonly customData?: CustomDataType;
  readonly status: NotifyEVChargingNeedsStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type NotifyEVChargingNeedsStatusEnumType = "Accepted" | "Rejected" | "Processing";

export type NotifyEVChargingScheduleRequest = {
  readonly customData?: CustomDataType;
  readonly timeBase: string;
  readonly chargingSchedule: ChargingScheduleType;
  readonly evseId: number;
};

export type NotifyEVChargingScheduleResponse = {
  readonly customData?: CustomDataType;
  readonly status: GenericStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type NotifyEventRequest = {
  readonly customData?: CustomDataType;
  readonly generatedAt: string;
  readonly tbc?: boolean;
  readonly seqNo: number;
  readonly eventData: NonEmpty<EventDataType>;
};

export type NotifyEventResponse = {
  readonly customData?: CustomDataType;
};

export type NotifyMonitoringReportRequest = {
  readonly customData?: CustomDataType;
  readonly monitor?: NonEmpty<MonitoringDataType>;
  readonly requestId: number;
  readonly tbc?: boolean;
  readonly seqNo: number;
  readonly generatedAt: string;
};

export type NotifyMonitoringReportResponse = {
  readonly customData?: CustomDataType;
};

export type NotifyReportRequest = {
  readonly customData?: CustomDataType;
  readonly requestId: number;
  readonly generatedAt: string;
  readonly reportData?: NonEmpty<ReportDataType>;
  readonly tbc?: boolean;
  readonly seqNo: number;
};

export type NotifyReportResponse = {
  readonly customData?: CustomDataType;
};

export type OCPPInterfaceEnumType =
  | "Wired0"
  | "Wired1"
  | "Wired2"
  | "Wired3"
  | "Wireless0"
  | "Wireless1"
  | "Wireless2"
  | "Wireless3";

export type OCPPTransportEnumType = "JSON" | "SOAP";

export type OCPPVersionEnumType = "OCPP12" | "OCPP15" | "OCPP16" | "OCPP20";

export type OCSPRequestDataType = {
  readonly customData?: CustomDataType;
  readonly hashAlgorithm: HashAlgorithmEnumType;
  readonly issuerNameHash: string;
  readonly issuerKeyHash: string;
  readonly serialNumber: string;
  readonly responderURL: string;
};

export type OperationalStatusEnumType = "Inoperative" | "Operative";

export type PhaseEnumType =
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

export type PublishFirmwareRequest = {
  readonly customData?: CustomDataType;
  readonly location: string;
  readonly retries?: number;
  readonly checksum: string;
  readonly requestId: number;
  readonly retryInterval?: number;
};

export type PublishFirmwareResponse = {
  readonly customData?: CustomDataType;
  readonly status: GenericStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type PublishFirmwareStatusEnumType =
  | "Idle"
  | "DownloadScheduled"
  | "Downloading"
  | "Downloaded"
  | "Published"
  | "DownloadFailed"
  | "DownloadPaused"
  | "InvalidChecksum"
  | "ChecksumVerified"
  | "PublishFailed";

export type PublishFirmwareStatusNotificationRequest = {
  readonly customData?: CustomDataType;
  readonly status: PublishFirmwareStatusEnumType;
  readonly location?: NonEmpty<string>;
  readonly requestId?: number;
};

export type PublishFirmwareStatusNotificationResponse = {
  readonly customData?: CustomDataType;
};

export type ReadingContextEnumType =
  | "Interruption.Begin"
  | "Interruption.End"
  | "Other"
  | "Sample.Clock"
  | "Sample.Periodic"
  | "Transaction.Begin"
  | "Transaction.End"
  | "Trigger";

export type ReasonEnumType =
  | "DeAuthorized"
  | "EmergencyStop"
  | "EnergyLimitReached"
  | "EVDisconnected"
  | "GroundFault"
  | "ImmediateReset"
  | "Local"
  | "LocalOutOfCredit"
  | "MasterPass"
  | "Other"
  | "OvercurrentFault"
  | "PowerLoss"
  | "PowerQuality"
  | "Reboot"
  | "Remote"
  | "SOCLimitReached"
  | "StoppedByEV"
  | "TimeLimitReached"
  | "Timeout";

export type RecurrencyKindEnumType = "Daily" | "Weekly";

export type RegistrationStatusEnumType = "Accepted" | "Pending" | "Rejected";

export type RelativeTimeIntervalType = {
  readonly customData?: CustomDataType;
  readonly start: number;
  readonly duration?: number;
};

export type ReportBaseEnumType = "ConfigurationInventory" | "FullInventory" | "SummaryInventory";

export type ReportChargingProfilesRequest = {
  readonly customData?: CustomDataType;
  readonly requestId: number;
  readonly chargingLimitSource: ChargingLimitSourceEnumType;
  readonly chargingProfile: NonEmpty<ChargingProfileType>;
  readonly tbc?: boolean;
  readonly evseId: number;
};

export type ReportChargingProfilesResponse = {
  readonly customData?: CustomDataType;
};

export type ReportDataType = {
  readonly customData?: CustomDataType;
  readonly component: ComponentType;
  readonly variable: VariableType;
  readonly variableAttribute: NonEmpty<VariableAttributeType>;
  readonly variableCharacteristics?: VariableCharacteristicsType;
};

export type RequestStartStopStatusEnumType = "Accepted" | "Rejected";

export type RequestStartTransactionRequest = {
  readonly customData?: CustomDataType;
  readonly evseId?: number;
  readonly groupIdToken?: IdTokenType;
  readonly idToken: IdTokenType;
  readonly remoteStartId: number;
  readonly chargingProfile?: ChargingProfileType;
};

export type RequestStartTransactionResponse = {
  readonly customData?: CustomDataType;
  readonly status: RequestStartStopStatusEnumType;
  readonly statusInfo?: StatusInfoType;
  readonly transactionId?: string;
};

export type RequestStopTransactionRequest = {
  readonly customData?: CustomDataType;
  readonly transactionId: string;
};

export type RequestStopTransactionResponse = {
  readonly customData?: CustomDataType;
  readonly status: RequestStartStopStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type ReservationStatusUpdateRequest = {
  readonly customData?: CustomDataType;
  readonly reservationId: number;
  readonly reservationUpdateStatus: ReservationUpdateStatusEnumType;
};

export type ReservationStatusUpdateResponse = {
  readonly customData?: CustomDataType;
};

export type ReservationUpdateStatusEnumType = "Expired" | "Removed";

export type ReserveNowRequest = {
  readonly customData?: CustomDataType;
  readonly id: number;
  readonly expiryDateTime: string;
  readonly connectorType?: ConnectorEnumType;
  readonly idToken: IdTokenType;
  readonly evseId?: number;
  readonly groupIdToken?: IdTokenType;
};

export type ReserveNowResponse = {
  readonly customData?: CustomDataType;
  readonly status: ReserveNowStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type ReserveNowStatusEnumType =
  | "Accepted"
  | "Faulted"
  | "Occupied"
  | "Rejected"
  | "Unavailable";

export type ResetEnumType = "Immediate" | "OnIdle";

export type ResetRequest = {
  readonly customData?: CustomDataType;
  readonly type: ResetEnumType;
  readonly evseId?: number;
};

export type ResetResponse = {
  readonly customData?: CustomDataType;
  readonly status: ResetStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type ResetStatusEnumType = "Accepted" | "Rejected" | "Scheduled";

export type SalesTariffEntryType = {
  readonly customData?: CustomDataType;
  readonly relativeTimeInterval: RelativeTimeIntervalType;
  readonly ePriceLevel?: number;
  readonly consumptionCost?: NonEmpty<ConsumptionCostType>;
};

export type SalesTariffType = {
  readonly customData?: CustomDataType;
  readonly id: number;
  readonly salesTariffDescription?: string;
  readonly numEPriceLevels?: number;
  readonly salesTariffEntry: NonEmpty<SalesTariffEntryType>;
};

export type SampledValueType = {
  readonly customData?: CustomDataType;
  readonly value: number;
  readonly context?: ReadingContextEnumType;
  readonly measurand?: MeasurandEnumType;
  readonly phase?: PhaseEnumType;
  readonly location?: LocationEnumType;
  readonly signedMeterValue?: SignedMeterValueType;
  readonly unitOfMeasure?: UnitOfMeasureType;
};

export type SecurityEventNotificationRequest = {
  readonly customData?: CustomDataType;
  readonly type: string;
  readonly timestamp: string;
  readonly techInfo?: string;
};

export type SecurityEventNotificationResponse = {
  readonly customData?: CustomDataType;
};

export type SendLocalListRequest = {
  readonly customData?: CustomDataType;
  readonly localAuthorizationList?: NonEmpty<AuthorizationData>;
  readonly versionNumber: number;
  readonly updateType: UpdateEnumType;
};

export type SendLocalListResponse = {
  readonly customData?: CustomDataType;
  readonly status: SendLocalListStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type SendLocalListStatusEnumType = "Accepted" | "Failed" | "VersionMismatch";

export type SetChargingProfileRequest = {
  readonly customData?: CustomDataType;
  readonly evseId: number;
  readonly chargingProfile: ChargingProfileType;
};

export type SetChargingProfileResponse = {
  readonly customData?: CustomDataType;
  readonly status: ChargingProfileStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type SetDisplayMessageRequest = {
  readonly customData?: CustomDataType;
  readonly message: MessageInfoType;
};

export type SetDisplayMessageResponse = {
  readonly customData?: CustomDataType;
  readonly status: DisplayMessageStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type SetMonitoringBaseRequest = {
  readonly customData?: CustomDataType;
  readonly monitoringBase: MonitoringBaseEnumType;
};

export type SetMonitoringBaseResponse = {
  readonly customData?: CustomDataType;
  readonly status: GenericDeviceModelStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type SetMonitoringDataType = {
  readonly customData?: CustomDataType;
  readonly id?: number;
  readonly transaction?: boolean;
  readonly value: number;
  readonly type: MonitorEnumType;
  readonly severity: number;
  readonly component: ComponentType;
  readonly variable: VariableType;
};

export type SetMonitoringLevelRequest = {
  readonly customData?: CustomDataType;
  readonly severity: number;
};

export type SetMonitoringLevelResponse = {
  readonly customData?: CustomDataType;
  readonly status: GenericStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type SetMonitoringResultType = {
  readonly customData?: CustomDataType;
  readonly id?: number;
  readonly statusInfo?: StatusInfoType;
  readonly status: SetMonitoringStatusEnumType;
  readonly type: MonitorEnumType;
  readonly component: ComponentType;
  readonly variable: VariableType;
  readonly severity: number;
};

export type SetMonitoringStatusEnumType =
  | "Accepted"
  | "UnknownComponent"
  | "UnknownVariable"
  | "UnsupportedMonitorType"
  | "Rejected"
  | "Duplicate";

export type SetNetworkProfileRequest = {
  readonly customData?: CustomDataType;
  readonly configurationSlot: number;
  readonly connectionData: NetworkConnectionProfileType;
};

export type SetNetworkProfileResponse = {
  readonly customData?: CustomDataType;
  readonly status: SetNetworkProfileStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type SetNetworkProfileStatusEnumType = "Accepted" | "Rejected" | "Failed";

export type SetVariableDataType = {
  readonly customData?: CustomDataType;
  readonly attributeType?: AttributeEnumType;
  readonly attributeValue: string;
  readonly component: ComponentType;
  readonly variable: VariableType;
};

export type SetVariableMonitoringRequest = {
  readonly customData?: CustomDataType;
  readonly setMonitoringData: NonEmpty<SetMonitoringDataType>;
};

export type SetVariableMonitoringResponse = {
  readonly customData?: CustomDataType;
  readonly setMonitoringResult: NonEmpty<SetMonitoringResultType>;
};

export type SetVariableResultType = {
  readonly customData?: CustomDataType;
  readonly attributeType?: AttributeEnumType;
  readonly attributeStatus: SetVariableStatusEnumType;
  readonly attributeStatusInfo?: StatusInfoType;
  readonly component: ComponentType;
  readonly variable: VariableType;
};

export type SetVariableStatusEnumType =
  | "Accepted"
  | "Rejected"
  | "UnknownComponent"
  | "UnknownVariable"
  | "NotSupportedAttributeType"
  | "RebootRequired";

export type SetVariablesRequest = {
  readonly customData?: CustomDataType;
  readonly setVariableData: NonEmpty<SetVariableDataType>;
};

export type SetVariablesResponse = {
  readonly customData?: CustomDataType;
  readonly setVariableResult: NonEmpty<SetVariableResultType>;
};

export type SignCertificateRequest = {
  readonly customData?: CustomDataType;
  readonly csr: string;
  readonly certificateType?: CertificateSigningUseEnumType;
};

export type SignCertificateResponse = {
  readonly customData?: CustomDataType;
  readonly status: GenericStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type SignedMeterValueType = {
  readonly customData?: CustomDataType;
  readonly signedMeterData: string;
  readonly signingMethod: string;
  readonly encodingMethod: string;
  readonly publicKey: string;
};

export type StatusInfoType = {
  readonly customData?: CustomDataType;
  readonly reasonCode: string;
  readonly additionalInfo?: string;
};

export type StatusNotificationRequest = {
  readonly customData?: CustomDataType;
  readonly timestamp: string;
  readonly connectorStatus: ConnectorStatusEnumType;
  readonly evseId: number;
  readonly connectorId: number;
};

export type StatusNotificationResponse = {
  readonly customData?: CustomDataType;
};

export type TransactionEventEnumType = "Ended" | "Started" | "Updated";

export type TransactionEventRequest = {
  readonly customData?: CustomDataType;
  readonly eventType: TransactionEventEnumType;
  readonly meterValue?: NonEmpty<MeterValueType>;
  readonly timestamp: string;
  readonly triggerReason: TriggerReasonEnumType;
  readonly seqNo: number;
  readonly offline?: boolean;
  readonly numberOfPhasesUsed?: number;
  readonly cableMaxCurrent?: number;
  readonly reservationId?: number;
  readonly transactionInfo: TransactionType;
  readonly evse?: EVSEType;
  readonly idToken?: IdTokenType;
};

export type TransactionEventResponse = {
  readonly customData?: CustomDataType;
  readonly totalCost?: number;
  readonly chargingPriority?: number;
  readonly idTokenInfo?: IdTokenInfoType;
  readonly updatedPersonalMessage?: MessageContentType;
};

export type TransactionType = {
  readonly customData?: CustomDataType;
  readonly transactionId: string;
  readonly chargingState?: ChargingStateEnumType;
  readonly timeSpentCharging?: number;
  readonly stoppedReason?: ReasonEnumType;
  readonly remoteStartId?: number;
};

export type TriggerMessageRequest = {
  readonly customData?: CustomDataType;
  readonly evse?: EVSEType;
  readonly requestedMessage: MessageTriggerEnumType;
};

export type TriggerMessageResponse = {
  readonly customData?: CustomDataType;
  readonly status: TriggerMessageStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type TriggerMessageStatusEnumType = "Accepted" | "Rejected" | "NotImplemented";

export type TriggerReasonEnumType =
  | "Authorized"
  | "CablePluggedIn"
  | "ChargingRateChanged"
  | "ChargingStateChanged"
  | "Deauthorized"
  | "EnergyLimitReached"
  | "EVCommunicationLost"
  | "EVConnectTimeout"
  | "MeterValueClock"
  | "MeterValuePeriodic"
  | "TimeLimitReached"
  | "Trigger"
  | "UnlockCommand"
  | "StopAuthorized"
  | "EVDeparted"
  | "EVDetected"
  | "RemoteStop"
  | "RemoteStart"
  | "AbnormalCondition"
  | "SignedDataReceived"
  | "ResetCommand";

export type UnitOfMeasureType = {
  readonly customData?: CustomDataType;
  readonly unit?: string;
  readonly multiplier?: number;
};

export type UnlockConnectorRequest = {
  readonly customData?: CustomDataType;
  readonly evseId: number;
  readonly connectorId: number;
};

export type UnlockConnectorResponse = {
  readonly customData?: CustomDataType;
  readonly status: UnlockStatusEnumType;
  readonly statusInfo?: StatusInfoType;
};

export type UnlockStatusEnumType =
  | "Unlocked"
  | "UnlockFailed"
  | "OngoingAuthorizedTransaction"
  | "UnknownConnector";

export type UnpublishFirmwareRequest = {
  readonly customData?: CustomDataType;
  readonly checksum: string;
};

export type UnpublishFirmwareResponse = {
  readonly customData?: CustomDataType;
  readonly status: UnpublishFirmwareStatusEnumType;
};

export type UnpublishFirmwareStatusEnumType = "DownloadOngoing" | "NoFirmware" | "Unpublished";

export type UpdateEnumType = "Differential" | "Full";

export type UpdateFirmwareRequest = {
  readonly customData?: CustomDataType;
  readonly retries?: number;
  readonly retryInterval?: number;
  readonly requestId: number;
  readonly firmware: FirmwareType;
};

export type UpdateFirmwareResponse = {
  readonly customData?: CustomDataType;
  readonly status: UpdateFirmwareStatusEnumType;
  readonly statusInfo?: StatusInfoType;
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
  | "Uploading"
  | "AcceptedCanceled";

export type VPNEnumType = "IKEv2" | "IPSec" | "L2TP" | "PPTP";

export type VPNType = {
  readonly customData?: CustomDataType;
  readonly server: string;
  readonly user: string;
  readonly group?: string;
  readonly password: string;
  readonly key: string;
  readonly type: VPNEnumType;
};

export type VariableAttributeType = {
  readonly customData?: CustomDataType;
  readonly type?: AttributeEnumType;
  readonly value?: string;
  readonly mutability?: MutabilityEnumType;
  readonly persistent?: boolean;
  readonly constant?: boolean;
};

export type VariableCharacteristicsType = {
  readonly customData?: CustomDataType;
  readonly unit?: string;
  readonly dataType: DataEnumType;
  readonly minLimit?: number;
  readonly maxLimit?: number;
  readonly valuesList?: string;
  readonly supportsMonitoring: boolean;
};

export type VariableMonitoringType = {
  readonly customData?: CustomDataType;
  readonly id: number;
  readonly transaction: boolean;
  readonly value: number;
  readonly type: MonitorEnumType;
  readonly severity: number;
};

export type VariableType = {
  readonly customData?: CustomDataType;
  readonly name: string;
  readonly instance?: string;
};

export interface CallRequests {
  Authorize: AuthorizeRequest;
  BootNotification: BootNotificationRequest;
  CancelReservation: CancelReservationRequest;
  CertificateSigned: CertificateSignedRequest;
  ChangeAvailability: ChangeAvailabilityRequest;
  ClearCache: ClearCacheRequest;
  ClearChargingProfile: ClearChargingProfileRequest;
  ClearDisplayMessage: ClearDisplayMessageRequest;
  ClearVariableMonitoring: ClearVariableMonitoringRequest;
  ClearedChargingLimit: ClearedChargingLimitRequest;
  CostUpdated: CostUpdatedRequest;
  CustomerInformation: CustomerInformationRequest;
  DataTransfer: DataTransferRequest;
  DeleteCertificate: DeleteCertificateRequest;
  FirmwareStatusNotification: FirmwareStatusNotificationRequest;
  Get15118EVCertificate: Get15118EVCertificateRequest;
  GetBaseReport: GetBaseReportRequest;
  GetCertificateStatus: GetCertificateStatusRequest;
  GetChargingProfiles: GetChargingProfilesRequest;
  GetCompositeSchedule: GetCompositeScheduleRequest;
  GetDisplayMessages: GetDisplayMessagesRequest;
  GetInstalledCertificateIds: GetInstalledCertificateIdsRequest;
  GetLocalListVersion: GetLocalListVersionRequest;
  GetLog: GetLogRequest;
  GetMonitoringReport: GetMonitoringReportRequest;
  GetReport: GetReportRequest;
  GetTransactionStatus: GetTransactionStatusRequest;
  GetVariables: GetVariablesRequest;
  Heartbeat: HeartbeatRequest;
  InstallCertificate: InstallCertificateRequest;
  LogStatusNotification: LogStatusNotificationRequest;
  MeterValues: MeterValuesRequest;
  NotifyChargingLimit: NotifyChargingLimitRequest;
  NotifyCustomerInformation: NotifyCustomerInformationRequest;
  NotifyDisplayMessages: NotifyDisplayMessagesRequest;
  NotifyEVChargingNeeds: NotifyEVChargingNeedsRequest;
  NotifyEVChargingSchedule: NotifyEVChargingScheduleRequest;
  NotifyEvent: NotifyEventRequest;
  NotifyMonitoringReport: NotifyMonitoringReportRequest;
  NotifyReport: NotifyReportRequest;
  PublishFirmware: PublishFirmwareRequest;
  PublishFirmwareStatusNotification: PublishFirmwareStatusNotificationRequest;
  ReportChargingProfiles: ReportChargingProfilesRequest;
  RequestStartTransaction: RequestStartTransactionRequest;
  RequestStopTransaction: RequestStopTransactionRequest;
  ReservationStatusUpdate: ReservationStatusUpdateRequest;
  ReserveNow: ReserveNowRequest;
  Reset: ResetRequest;
  SecurityEventNotification: SecurityEventNotificationRequest;
  SendLocalList: SendLocalListRequest;
  SetChargingProfile: SetChargingProfileRequest;
  SetDisplayMessage: SetDisplayMessageRequest;
  SetMonitoringBase: SetMonitoringBaseRequest;
  SetMonitoringLevel: SetMonitoringLevelRequest;
  SetNetworkProfile: SetNetworkProfileRequest;
  SetVariableMonitoring: SetVariableMonitoringRequest;
  SetVariables: SetVariablesRequest;
  SignCertificate: SignCertificateRequest;
  StatusNotification: StatusNotificationRequest;
  TransactionEvent: TransactionEventRequest;
  TriggerMessage: TriggerMessageRequest;
  UnlockConnector: UnlockConnectorRequest;
  UnpublishFirmware: UnpublishFirmwareRequest;
  UpdateFirmware: UpdateFirmwareRequest;
}

export interface CallResponses {
  Authorize: AuthorizeResponse;
  BootNotification: BootNotificationResponse;
  CancelReservation: CancelReservationResponse;
  CertificateSigned: CertificateSignedResponse;
  ChangeAvailability: ChangeAvailabilityResponse;
  ClearCache: ClearCacheResponse;
  ClearChargingProfile: ClearChargingProfileResponse;
  ClearDisplayMessage: ClearDisplayMessageResponse;
  ClearVariableMonitoring: ClearVariableMonitoringResponse;
  ClearedChargingLimit: ClearedChargingLimitResponse;
  CostUpdated: CostUpdatedResponse;
  CustomerInformation: CustomerInformationResponse;
  DataTransfer: DataTransferResponse;
  DeleteCertificate: DeleteCertificateResponse;
  FirmwareStatusNotification: FirmwareStatusNotificationResponse;
  Get15118EVCertificate: Get15118EVCertificateResponse;
  GetBaseReport: GetBaseReportResponse;
  GetCertificateStatus: GetCertificateStatusResponse;
  GetChargingProfiles: GetChargingProfilesResponse;
  GetCompositeSchedule: GetCompositeScheduleResponse;
  GetDisplayMessages: GetDisplayMessagesResponse;
  GetInstalledCertificateIds: GetInstalledCertificateIdsResponse;
  GetLocalListVersion: GetLocalListVersionResponse;
  GetLog: GetLogResponse;
  GetMonitoringReport: GetMonitoringReportResponse;
  GetReport: GetReportResponse;
  GetTransactionStatus: GetTransactionStatusResponse;
  GetVariables: GetVariablesResponse;
  Heartbeat: HeartbeatResponse;
  InstallCertificate: InstallCertificateResponse;
  LogStatusNotification: LogStatusNotificationResponse;
  MeterValues: MeterValuesResponse;
  NotifyChargingLimit: NotifyChargingLimitResponse;
  NotifyCustomerInformation: NotifyCustomerInformationResponse;
  NotifyDisplayMessages: NotifyDisplayMessagesResponse;
  NotifyEVChargingNeeds: NotifyEVChargingNeedsResponse;
  NotifyEVChargingSchedule: NotifyEVChargingScheduleResponse;
  NotifyEvent: NotifyEventResponse;
  NotifyMonitoringReport: NotifyMonitoringReportResponse;
  NotifyReport: NotifyReportResponse;
  PublishFirmware: PublishFirmwareResponse;
  PublishFirmwareStatusNotification: PublishFirmwareStatusNotificationResponse;
  ReportChargingProfiles: ReportChargingProfilesResponse;
  RequestStartTransaction: RequestStartTransactionResponse;
  RequestStopTransaction: RequestStopTransactionResponse;
  ReservationStatusUpdate: ReservationStatusUpdateResponse;
  ReserveNow: ReserveNowResponse;
  Reset: ResetResponse;
  SecurityEventNotification: SecurityEventNotificationResponse;
  SendLocalList: SendLocalListResponse;
  SetChargingProfile: SetChargingProfileResponse;
  SetDisplayMessage: SetDisplayMessageResponse;
  SetMonitoringBase: SetMonitoringBaseResponse;
  SetMonitoringLevel: SetMonitoringLevelResponse;
  SetNetworkProfile: SetNetworkProfileResponse;
  SetVariableMonitoring: SetVariableMonitoringResponse;
  SetVariables: SetVariablesResponse;
  SignCertificate: SignCertificateResponse;
  StatusNotification: StatusNotificationResponse;
  TransactionEvent: TransactionEventResponse;
  TriggerMessage: TriggerMessageResponse;
  UnlockConnector: UnlockConnectorResponse;
  UnpublishFirmware: UnpublishFirmwareResponse;
  UpdateFirmware: UpdateFirmwareResponse;
}

export type SendPayloads = Record<never, never>;

/** A list of `minItems` 1. */
type NonEmpty<T> = readonly [T, ...T[]];
