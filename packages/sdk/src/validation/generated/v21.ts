// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 2.1
// edition: 2
// archiveSha256: f4aa06d6a12a5ec6fc6974774c87abc5a77cbb887ee603eb713bceacb7b1ab8f
// schemaManifestSha256: 64b6644dd1c964785dfacbbba4fc62389becec6b353c310af18229b8621cac26

import type { VersionSchemas } from "../schemas.js";
import AFRRSignalRequest from "../../../schemas/v21/AFRRSignalRequest.json" with { type: "json" };
import AdjustPeriodicEventStreamRequest from "../../../schemas/v21/AdjustPeriodicEventStreamRequest.json" with { type: "json" };
import AuthorizeRequest from "../../../schemas/v21/AuthorizeRequest.json" with { type: "json" };
import BatterySwapRequest from "../../../schemas/v21/BatterySwapRequest.json" with { type: "json" };
import BootNotificationRequest from "../../../schemas/v21/BootNotificationRequest.json" with { type: "json" };
import CancelReservationRequest from "../../../schemas/v21/CancelReservationRequest.json" with { type: "json" };
import CertificateSignedRequest from "../../../schemas/v21/CertificateSignedRequest.json" with { type: "json" };
import ChangeAvailabilityRequest from "../../../schemas/v21/ChangeAvailabilityRequest.json" with { type: "json" };
import ChangeTransactionTariffRequest from "../../../schemas/v21/ChangeTransactionTariffRequest.json" with { type: "json" };
import ClearCacheRequest from "../../../schemas/v21/ClearCacheRequest.json" with { type: "json" };
import ClearChargingProfileRequest from "../../../schemas/v21/ClearChargingProfileRequest.json" with { type: "json" };
import ClearDERControlRequest from "../../../schemas/v21/ClearDERControlRequest.json" with { type: "json" };
import ClearDisplayMessageRequest from "../../../schemas/v21/ClearDisplayMessageRequest.json" with { type: "json" };
import ClearTariffsRequest from "../../../schemas/v21/ClearTariffsRequest.json" with { type: "json" };
import ClearVariableMonitoringRequest from "../../../schemas/v21/ClearVariableMonitoringRequest.json" with { type: "json" };
import ClearedChargingLimitRequest from "../../../schemas/v21/ClearedChargingLimitRequest.json" with { type: "json" };
import ClosePeriodicEventStreamRequest from "../../../schemas/v21/ClosePeriodicEventStreamRequest.json" with { type: "json" };
import CostUpdatedRequest from "../../../schemas/v21/CostUpdatedRequest.json" with { type: "json" };
import CustomerInformationRequest from "../../../schemas/v21/CustomerInformationRequest.json" with { type: "json" };
import DataTransferRequest from "../../../schemas/v21/DataTransferRequest.json" with { type: "json" };
import DeleteCertificateRequest from "../../../schemas/v21/DeleteCertificateRequest.json" with { type: "json" };
import FirmwareStatusNotificationRequest from "../../../schemas/v21/FirmwareStatusNotificationRequest.json" with { type: "json" };
import Get15118EVCertificateRequest from "../../../schemas/v21/Get15118EVCertificateRequest.json" with { type: "json" };
import GetBaseReportRequest from "../../../schemas/v21/GetBaseReportRequest.json" with { type: "json" };
import GetCertificateChainStatusRequest from "../../../schemas/v21/GetCertificateChainStatusRequest.json" with { type: "json" };
import GetCertificateStatusRequest from "../../../schemas/v21/GetCertificateStatusRequest.json" with { type: "json" };
import GetChargingProfilesRequest from "../../../schemas/v21/GetChargingProfilesRequest.json" with { type: "json" };
import GetCompositeScheduleRequest from "../../../schemas/v21/GetCompositeScheduleRequest.json" with { type: "json" };
import GetDERControlRequest from "../../../schemas/v21/GetDERControlRequest.json" with { type: "json" };
import GetDisplayMessagesRequest from "../../../schemas/v21/GetDisplayMessagesRequest.json" with { type: "json" };
import GetInstalledCertificateIdsRequest from "../../../schemas/v21/GetInstalledCertificateIdsRequest.json" with { type: "json" };
import GetLocalListVersionRequest from "../../../schemas/v21/GetLocalListVersionRequest.json" with { type: "json" };
import GetLogRequest from "../../../schemas/v21/GetLogRequest.json" with { type: "json" };
import GetMonitoringReportRequest from "../../../schemas/v21/GetMonitoringReportRequest.json" with { type: "json" };
import GetPeriodicEventStreamRequest from "../../../schemas/v21/GetPeriodicEventStreamRequest.json" with { type: "json" };
import GetReportRequest from "../../../schemas/v21/GetReportRequest.json" with { type: "json" };
import GetTariffsRequest from "../../../schemas/v21/GetTariffsRequest.json" with { type: "json" };
import GetTransactionStatusRequest from "../../../schemas/v21/GetTransactionStatusRequest.json" with { type: "json" };
import GetVariablesRequest from "../../../schemas/v21/GetVariablesRequest.json" with { type: "json" };
import HeartbeatRequest from "../../../schemas/v21/HeartbeatRequest.json" with { type: "json" };
import InstallCertificateRequest from "../../../schemas/v21/InstallCertificateRequest.json" with { type: "json" };
import LogStatusNotificationRequest from "../../../schemas/v21/LogStatusNotificationRequest.json" with { type: "json" };
import MeterValuesRequest from "../../../schemas/v21/MeterValuesRequest.json" with { type: "json" };
import NotifyAllowedEnergyTransferRequest from "../../../schemas/v21/NotifyAllowedEnergyTransferRequest.json" with { type: "json" };
import NotifyChargingLimitRequest from "../../../schemas/v21/NotifyChargingLimitRequest.json" with { type: "json" };
import NotifyCustomerInformationRequest from "../../../schemas/v21/NotifyCustomerInformationRequest.json" with { type: "json" };
import NotifyDERAlarmRequest from "../../../schemas/v21/NotifyDERAlarmRequest.json" with { type: "json" };
import NotifyDERStartStopRequest from "../../../schemas/v21/NotifyDERStartStopRequest.json" with { type: "json" };
import NotifyDisplayMessagesRequest from "../../../schemas/v21/NotifyDisplayMessagesRequest.json" with { type: "json" };
import NotifyEVChargingNeedsRequest from "../../../schemas/v21/NotifyEVChargingNeedsRequest.json" with { type: "json" };
import NotifyEVChargingScheduleRequest from "../../../schemas/v21/NotifyEVChargingScheduleRequest.json" with { type: "json" };
import NotifyEventRequest from "../../../schemas/v21/NotifyEventRequest.json" with { type: "json" };
import NotifyMonitoringReportRequest from "../../../schemas/v21/NotifyMonitoringReportRequest.json" with { type: "json" };
import NotifyPriorityChargingRequest from "../../../schemas/v21/NotifyPriorityChargingRequest.json" with { type: "json" };
import NotifyReportRequest from "../../../schemas/v21/NotifyReportRequest.json" with { type: "json" };
import NotifySettlementRequest from "../../../schemas/v21/NotifySettlementRequest.json" with { type: "json" };
import NotifyWebPaymentStartedRequest from "../../../schemas/v21/NotifyWebPaymentStartedRequest.json" with { type: "json" };
import OpenPeriodicEventStreamRequest from "../../../schemas/v21/OpenPeriodicEventStreamRequest.json" with { type: "json" };
import PublishFirmwareRequest from "../../../schemas/v21/PublishFirmwareRequest.json" with { type: "json" };
import PublishFirmwareStatusNotificationRequest from "../../../schemas/v21/PublishFirmwareStatusNotificationRequest.json" with { type: "json" };
import PullDynamicScheduleUpdateRequest from "../../../schemas/v21/PullDynamicScheduleUpdateRequest.json" with { type: "json" };
import ReportChargingProfilesRequest from "../../../schemas/v21/ReportChargingProfilesRequest.json" with { type: "json" };
import ReportDERControlRequest from "../../../schemas/v21/ReportDERControlRequest.json" with { type: "json" };
import RequestBatterySwapRequest from "../../../schemas/v21/RequestBatterySwapRequest.json" with { type: "json" };
import RequestStartTransactionRequest from "../../../schemas/v21/RequestStartTransactionRequest.json" with { type: "json" };
import RequestStopTransactionRequest from "../../../schemas/v21/RequestStopTransactionRequest.json" with { type: "json" };
import ReservationStatusUpdateRequest from "../../../schemas/v21/ReservationStatusUpdateRequest.json" with { type: "json" };
import ReserveNowRequest from "../../../schemas/v21/ReserveNowRequest.json" with { type: "json" };
import ResetRequest from "../../../schemas/v21/ResetRequest.json" with { type: "json" };
import SecurityEventNotificationRequest from "../../../schemas/v21/SecurityEventNotificationRequest.json" with { type: "json" };
import SendLocalListRequest from "../../../schemas/v21/SendLocalListRequest.json" with { type: "json" };
import SetChargingProfileRequest from "../../../schemas/v21/SetChargingProfileRequest.json" with { type: "json" };
import SetDERControlRequest from "../../../schemas/v21/SetDERControlRequest.json" with { type: "json" };
import SetDefaultTariffRequest from "../../../schemas/v21/SetDefaultTariffRequest.json" with { type: "json" };
import SetDisplayMessageRequest from "../../../schemas/v21/SetDisplayMessageRequest.json" with { type: "json" };
import SetMonitoringBaseRequest from "../../../schemas/v21/SetMonitoringBaseRequest.json" with { type: "json" };
import SetMonitoringLevelRequest from "../../../schemas/v21/SetMonitoringLevelRequest.json" with { type: "json" };
import SetNetworkProfileRequest from "../../../schemas/v21/SetNetworkProfileRequest.json" with { type: "json" };
import SetVariableMonitoringRequest from "../../../schemas/v21/SetVariableMonitoringRequest.json" with { type: "json" };
import SetVariablesRequest from "../../../schemas/v21/SetVariablesRequest.json" with { type: "json" };
import SignCertificateRequest from "../../../schemas/v21/SignCertificateRequest.json" with { type: "json" };
import StatusNotificationRequest from "../../../schemas/v21/StatusNotificationRequest.json" with { type: "json" };
import TransactionEventRequest from "../../../schemas/v21/TransactionEventRequest.json" with { type: "json" };
import TriggerMessageRequest from "../../../schemas/v21/TriggerMessageRequest.json" with { type: "json" };
import UnlockConnectorRequest from "../../../schemas/v21/UnlockConnectorRequest.json" with { type: "json" };
import UnpublishFirmwareRequest from "../../../schemas/v21/UnpublishFirmwareRequest.json" with { type: "json" };
import UpdateDynamicScheduleRequest from "../../../schemas/v21/UpdateDynamicScheduleRequest.json" with { type: "json" };
import UpdateFirmwareRequest from "../../../schemas/v21/UpdateFirmwareRequest.json" with { type: "json" };
import UsePriorityChargingRequest from "../../../schemas/v21/UsePriorityChargingRequest.json" with { type: "json" };
import VatNumberValidationRequest from "../../../schemas/v21/VatNumberValidationRequest.json" with { type: "json" };
import AFRRSignalResponse from "../../../schemas/v21/AFRRSignalResponse.json" with { type: "json" };
import AdjustPeriodicEventStreamResponse from "../../../schemas/v21/AdjustPeriodicEventStreamResponse.json" with { type: "json" };
import AuthorizeResponse from "../../../schemas/v21/AuthorizeResponse.json" with { type: "json" };
import BatterySwapResponse from "../../../schemas/v21/BatterySwapResponse.json" with { type: "json" };
import BootNotificationResponse from "../../../schemas/v21/BootNotificationResponse.json" with { type: "json" };
import CancelReservationResponse from "../../../schemas/v21/CancelReservationResponse.json" with { type: "json" };
import CertificateSignedResponse from "../../../schemas/v21/CertificateSignedResponse.json" with { type: "json" };
import ChangeAvailabilityResponse from "../../../schemas/v21/ChangeAvailabilityResponse.json" with { type: "json" };
import ChangeTransactionTariffResponse from "../../../schemas/v21/ChangeTransactionTariffResponse.json" with { type: "json" };
import ClearCacheResponse from "../../../schemas/v21/ClearCacheResponse.json" with { type: "json" };
import ClearChargingProfileResponse from "../../../schemas/v21/ClearChargingProfileResponse.json" with { type: "json" };
import ClearDERControlResponse from "../../../schemas/v21/ClearDERControlResponse.json" with { type: "json" };
import ClearDisplayMessageResponse from "../../../schemas/v21/ClearDisplayMessageResponse.json" with { type: "json" };
import ClearTariffsResponse from "../../../schemas/v21/ClearTariffsResponse.json" with { type: "json" };
import ClearVariableMonitoringResponse from "../../../schemas/v21/ClearVariableMonitoringResponse.json" with { type: "json" };
import ClearedChargingLimitResponse from "../../../schemas/v21/ClearedChargingLimitResponse.json" with { type: "json" };
import ClosePeriodicEventStreamResponse from "../../../schemas/v21/ClosePeriodicEventStreamResponse.json" with { type: "json" };
import CostUpdatedResponse from "../../../schemas/v21/CostUpdatedResponse.json" with { type: "json" };
import CustomerInformationResponse from "../../../schemas/v21/CustomerInformationResponse.json" with { type: "json" };
import DataTransferResponse from "../../../schemas/v21/DataTransferResponse.json" with { type: "json" };
import DeleteCertificateResponse from "../../../schemas/v21/DeleteCertificateResponse.json" with { type: "json" };
import FirmwareStatusNotificationResponse from "../../../schemas/v21/FirmwareStatusNotificationResponse.json" with { type: "json" };
import Get15118EVCertificateResponse from "../../../schemas/v21/Get15118EVCertificateResponse.json" with { type: "json" };
import GetBaseReportResponse from "../../../schemas/v21/GetBaseReportResponse.json" with { type: "json" };
import GetCertificateChainStatusResponse from "../../../schemas/v21/GetCertificateChainStatusResponse.json" with { type: "json" };
import GetCertificateStatusResponse from "../../../schemas/v21/GetCertificateStatusResponse.json" with { type: "json" };
import GetChargingProfilesResponse from "../../../schemas/v21/GetChargingProfilesResponse.json" with { type: "json" };
import GetCompositeScheduleResponse from "../../../schemas/v21/GetCompositeScheduleResponse.json" with { type: "json" };
import GetDERControlResponse from "../../../schemas/v21/GetDERControlResponse.json" with { type: "json" };
import GetDisplayMessagesResponse from "../../../schemas/v21/GetDisplayMessagesResponse.json" with { type: "json" };
import GetInstalledCertificateIdsResponse from "../../../schemas/v21/GetInstalledCertificateIdsResponse.json" with { type: "json" };
import GetLocalListVersionResponse from "../../../schemas/v21/GetLocalListVersionResponse.json" with { type: "json" };
import GetLogResponse from "../../../schemas/v21/GetLogResponse.json" with { type: "json" };
import GetMonitoringReportResponse from "../../../schemas/v21/GetMonitoringReportResponse.json" with { type: "json" };
import GetPeriodicEventStreamResponse from "../../../schemas/v21/GetPeriodicEventStreamResponse.json" with { type: "json" };
import GetReportResponse from "../../../schemas/v21/GetReportResponse.json" with { type: "json" };
import GetTariffsResponse from "../../../schemas/v21/GetTariffsResponse.json" with { type: "json" };
import GetTransactionStatusResponse from "../../../schemas/v21/GetTransactionStatusResponse.json" with { type: "json" };
import GetVariablesResponse from "../../../schemas/v21/GetVariablesResponse.json" with { type: "json" };
import HeartbeatResponse from "../../../schemas/v21/HeartbeatResponse.json" with { type: "json" };
import InstallCertificateResponse from "../../../schemas/v21/InstallCertificateResponse.json" with { type: "json" };
import LogStatusNotificationResponse from "../../../schemas/v21/LogStatusNotificationResponse.json" with { type: "json" };
import MeterValuesResponse from "../../../schemas/v21/MeterValuesResponse.json" with { type: "json" };
import NotifyAllowedEnergyTransferResponse from "../../../schemas/v21/NotifyAllowedEnergyTransferResponse.json" with { type: "json" };
import NotifyChargingLimitResponse from "../../../schemas/v21/NotifyChargingLimitResponse.json" with { type: "json" };
import NotifyCustomerInformationResponse from "../../../schemas/v21/NotifyCustomerInformationResponse.json" with { type: "json" };
import NotifyDERAlarmResponse from "../../../schemas/v21/NotifyDERAlarmResponse.json" with { type: "json" };
import NotifyDERStartStopResponse from "../../../schemas/v21/NotifyDERStartStopResponse.json" with { type: "json" };
import NotifyDisplayMessagesResponse from "../../../schemas/v21/NotifyDisplayMessagesResponse.json" with { type: "json" };
import NotifyEVChargingNeedsResponse from "../../../schemas/v21/NotifyEVChargingNeedsResponse.json" with { type: "json" };
import NotifyEVChargingScheduleResponse from "../../../schemas/v21/NotifyEVChargingScheduleResponse.json" with { type: "json" };
import NotifyEventResponse from "../../../schemas/v21/NotifyEventResponse.json" with { type: "json" };
import NotifyMonitoringReportResponse from "../../../schemas/v21/NotifyMonitoringReportResponse.json" with { type: "json" };
import NotifyPriorityChargingResponse from "../../../schemas/v21/NotifyPriorityChargingResponse.json" with { type: "json" };
import NotifyReportResponse from "../../../schemas/v21/NotifyReportResponse.json" with { type: "json" };
import NotifySettlementResponse from "../../../schemas/v21/NotifySettlementResponse.json" with { type: "json" };
import NotifyWebPaymentStartedResponse from "../../../schemas/v21/NotifyWebPaymentStartedResponse.json" with { type: "json" };
import OpenPeriodicEventStreamResponse from "../../../schemas/v21/OpenPeriodicEventStreamResponse.json" with { type: "json" };
import PublishFirmwareResponse from "../../../schemas/v21/PublishFirmwareResponse.json" with { type: "json" };
import PublishFirmwareStatusNotificationResponse from "../../../schemas/v21/PublishFirmwareStatusNotificationResponse.json" with { type: "json" };
import PullDynamicScheduleUpdateResponse from "../../../schemas/v21/PullDynamicScheduleUpdateResponse.json" with { type: "json" };
import ReportChargingProfilesResponse from "../../../schemas/v21/ReportChargingProfilesResponse.json" with { type: "json" };
import ReportDERControlResponse from "../../../schemas/v21/ReportDERControlResponse.json" with { type: "json" };
import RequestBatterySwapResponse from "../../../schemas/v21/RequestBatterySwapResponse.json" with { type: "json" };
import RequestStartTransactionResponse from "../../../schemas/v21/RequestStartTransactionResponse.json" with { type: "json" };
import RequestStopTransactionResponse from "../../../schemas/v21/RequestStopTransactionResponse.json" with { type: "json" };
import ReservationStatusUpdateResponse from "../../../schemas/v21/ReservationStatusUpdateResponse.json" with { type: "json" };
import ReserveNowResponse from "../../../schemas/v21/ReserveNowResponse.json" with { type: "json" };
import ResetResponse from "../../../schemas/v21/ResetResponse.json" with { type: "json" };
import SecurityEventNotificationResponse from "../../../schemas/v21/SecurityEventNotificationResponse.json" with { type: "json" };
import SendLocalListResponse from "../../../schemas/v21/SendLocalListResponse.json" with { type: "json" };
import SetChargingProfileResponse from "../../../schemas/v21/SetChargingProfileResponse.json" with { type: "json" };
import SetDERControlResponse from "../../../schemas/v21/SetDERControlResponse.json" with { type: "json" };
import SetDefaultTariffResponse from "../../../schemas/v21/SetDefaultTariffResponse.json" with { type: "json" };
import SetDisplayMessageResponse from "../../../schemas/v21/SetDisplayMessageResponse.json" with { type: "json" };
import SetMonitoringBaseResponse from "../../../schemas/v21/SetMonitoringBaseResponse.json" with { type: "json" };
import SetMonitoringLevelResponse from "../../../schemas/v21/SetMonitoringLevelResponse.json" with { type: "json" };
import SetNetworkProfileResponse from "../../../schemas/v21/SetNetworkProfileResponse.json" with { type: "json" };
import SetVariableMonitoringResponse from "../../../schemas/v21/SetVariableMonitoringResponse.json" with { type: "json" };
import SetVariablesResponse from "../../../schemas/v21/SetVariablesResponse.json" with { type: "json" };
import SignCertificateResponse from "../../../schemas/v21/SignCertificateResponse.json" with { type: "json" };
import StatusNotificationResponse from "../../../schemas/v21/StatusNotificationResponse.json" with { type: "json" };
import TransactionEventResponse from "../../../schemas/v21/TransactionEventResponse.json" with { type: "json" };
import TriggerMessageResponse from "../../../schemas/v21/TriggerMessageResponse.json" with { type: "json" };
import UnlockConnectorResponse from "../../../schemas/v21/UnlockConnectorResponse.json" with { type: "json" };
import UnpublishFirmwareResponse from "../../../schemas/v21/UnpublishFirmwareResponse.json" with { type: "json" };
import UpdateDynamicScheduleResponse from "../../../schemas/v21/UpdateDynamicScheduleResponse.json" with { type: "json" };
import UpdateFirmwareResponse from "../../../schemas/v21/UpdateFirmwareResponse.json" with { type: "json" };
import UsePriorityChargingResponse from "../../../schemas/v21/UsePriorityChargingResponse.json" with { type: "json" };
import VatNumberValidationResponse from "../../../schemas/v21/VatNumberValidationResponse.json" with { type: "json" };
import NotifyPeriodicEventStreamSend from "../../../schemas/v21/NotifyPeriodicEventStream.json" with { type: "json" };

/*!
 * OCPP 2.1 JSON schemas, published by the Open Charge Alliance (https://openchargealliance.org).
 * Copyright Open Charge Alliance, CC BY-ND 4.0 (https://creativecommons.org/licenses/by-nd/4.0/).
 * Attribution and terms: schemas/NOTICE.md and provenance/NOTICE.md of the npm package @open-ocpp-stack/ocpp-ts.
 */
export const schemas: VersionSchemas<"2.1"> = {
  version: "2.1",
  request: {
    AFRRSignal: AFRRSignalRequest,
    AdjustPeriodicEventStream: AdjustPeriodicEventStreamRequest,
    Authorize: AuthorizeRequest,
    BatterySwap: BatterySwapRequest,
    BootNotification: BootNotificationRequest,
    CancelReservation: CancelReservationRequest,
    CertificateSigned: CertificateSignedRequest,
    ChangeAvailability: ChangeAvailabilityRequest,
    ChangeTransactionTariff: ChangeTransactionTariffRequest,
    ClearCache: ClearCacheRequest,
    ClearChargingProfile: ClearChargingProfileRequest,
    ClearDERControl: ClearDERControlRequest,
    ClearDisplayMessage: ClearDisplayMessageRequest,
    ClearTariffs: ClearTariffsRequest,
    ClearVariableMonitoring: ClearVariableMonitoringRequest,
    ClearedChargingLimit: ClearedChargingLimitRequest,
    ClosePeriodicEventStream: ClosePeriodicEventStreamRequest,
    CostUpdated: CostUpdatedRequest,
    CustomerInformation: CustomerInformationRequest,
    DataTransfer: DataTransferRequest,
    DeleteCertificate: DeleteCertificateRequest,
    FirmwareStatusNotification: FirmwareStatusNotificationRequest,
    Get15118EVCertificate: Get15118EVCertificateRequest,
    GetBaseReport: GetBaseReportRequest,
    GetCertificateChainStatus: GetCertificateChainStatusRequest,
    GetCertificateStatus: GetCertificateStatusRequest,
    GetChargingProfiles: GetChargingProfilesRequest,
    GetCompositeSchedule: GetCompositeScheduleRequest,
    GetDERControl: GetDERControlRequest,
    GetDisplayMessages: GetDisplayMessagesRequest,
    GetInstalledCertificateIds: GetInstalledCertificateIdsRequest,
    GetLocalListVersion: GetLocalListVersionRequest,
    GetLog: GetLogRequest,
    GetMonitoringReport: GetMonitoringReportRequest,
    GetPeriodicEventStream: GetPeriodicEventStreamRequest,
    GetReport: GetReportRequest,
    GetTariffs: GetTariffsRequest,
    GetTransactionStatus: GetTransactionStatusRequest,
    GetVariables: GetVariablesRequest,
    Heartbeat: HeartbeatRequest,
    InstallCertificate: InstallCertificateRequest,
    LogStatusNotification: LogStatusNotificationRequest,
    MeterValues: MeterValuesRequest,
    NotifyAllowedEnergyTransfer: NotifyAllowedEnergyTransferRequest,
    NotifyChargingLimit: NotifyChargingLimitRequest,
    NotifyCustomerInformation: NotifyCustomerInformationRequest,
    NotifyDERAlarm: NotifyDERAlarmRequest,
    NotifyDERStartStop: NotifyDERStartStopRequest,
    NotifyDisplayMessages: NotifyDisplayMessagesRequest,
    NotifyEVChargingNeeds: NotifyEVChargingNeedsRequest,
    NotifyEVChargingSchedule: NotifyEVChargingScheduleRequest,
    NotifyEvent: NotifyEventRequest,
    NotifyMonitoringReport: NotifyMonitoringReportRequest,
    NotifyPriorityCharging: NotifyPriorityChargingRequest,
    NotifyReport: NotifyReportRequest,
    NotifySettlement: NotifySettlementRequest,
    NotifyWebPaymentStarted: NotifyWebPaymentStartedRequest,
    OpenPeriodicEventStream: OpenPeriodicEventStreamRequest,
    PublishFirmware: PublishFirmwareRequest,
    PublishFirmwareStatusNotification: PublishFirmwareStatusNotificationRequest,
    PullDynamicScheduleUpdate: PullDynamicScheduleUpdateRequest,
    ReportChargingProfiles: ReportChargingProfilesRequest,
    ReportDERControl: ReportDERControlRequest,
    RequestBatterySwap: RequestBatterySwapRequest,
    RequestStartTransaction: RequestStartTransactionRequest,
    RequestStopTransaction: RequestStopTransactionRequest,
    ReservationStatusUpdate: ReservationStatusUpdateRequest,
    ReserveNow: ReserveNowRequest,
    Reset: ResetRequest,
    SecurityEventNotification: SecurityEventNotificationRequest,
    SendLocalList: SendLocalListRequest,
    SetChargingProfile: SetChargingProfileRequest,
    SetDERControl: SetDERControlRequest,
    SetDefaultTariff: SetDefaultTariffRequest,
    SetDisplayMessage: SetDisplayMessageRequest,
    SetMonitoringBase: SetMonitoringBaseRequest,
    SetMonitoringLevel: SetMonitoringLevelRequest,
    SetNetworkProfile: SetNetworkProfileRequest,
    SetVariableMonitoring: SetVariableMonitoringRequest,
    SetVariables: SetVariablesRequest,
    SignCertificate: SignCertificateRequest,
    StatusNotification: StatusNotificationRequest,
    TransactionEvent: TransactionEventRequest,
    TriggerMessage: TriggerMessageRequest,
    UnlockConnector: UnlockConnectorRequest,
    UnpublishFirmware: UnpublishFirmwareRequest,
    UpdateDynamicSchedule: UpdateDynamicScheduleRequest,
    UpdateFirmware: UpdateFirmwareRequest,
    UsePriorityCharging: UsePriorityChargingRequest,
    VatNumberValidation: VatNumberValidationRequest,
  },
  response: {
    AFRRSignal: AFRRSignalResponse,
    AdjustPeriodicEventStream: AdjustPeriodicEventStreamResponse,
    Authorize: AuthorizeResponse,
    BatterySwap: BatterySwapResponse,
    BootNotification: BootNotificationResponse,
    CancelReservation: CancelReservationResponse,
    CertificateSigned: CertificateSignedResponse,
    ChangeAvailability: ChangeAvailabilityResponse,
    ChangeTransactionTariff: ChangeTransactionTariffResponse,
    ClearCache: ClearCacheResponse,
    ClearChargingProfile: ClearChargingProfileResponse,
    ClearDERControl: ClearDERControlResponse,
    ClearDisplayMessage: ClearDisplayMessageResponse,
    ClearTariffs: ClearTariffsResponse,
    ClearVariableMonitoring: ClearVariableMonitoringResponse,
    ClearedChargingLimit: ClearedChargingLimitResponse,
    ClosePeriodicEventStream: ClosePeriodicEventStreamResponse,
    CostUpdated: CostUpdatedResponse,
    CustomerInformation: CustomerInformationResponse,
    DataTransfer: DataTransferResponse,
    DeleteCertificate: DeleteCertificateResponse,
    FirmwareStatusNotification: FirmwareStatusNotificationResponse,
    Get15118EVCertificate: Get15118EVCertificateResponse,
    GetBaseReport: GetBaseReportResponse,
    GetCertificateChainStatus: GetCertificateChainStatusResponse,
    GetCertificateStatus: GetCertificateStatusResponse,
    GetChargingProfiles: GetChargingProfilesResponse,
    GetCompositeSchedule: GetCompositeScheduleResponse,
    GetDERControl: GetDERControlResponse,
    GetDisplayMessages: GetDisplayMessagesResponse,
    GetInstalledCertificateIds: GetInstalledCertificateIdsResponse,
    GetLocalListVersion: GetLocalListVersionResponse,
    GetLog: GetLogResponse,
    GetMonitoringReport: GetMonitoringReportResponse,
    GetPeriodicEventStream: GetPeriodicEventStreamResponse,
    GetReport: GetReportResponse,
    GetTariffs: GetTariffsResponse,
    GetTransactionStatus: GetTransactionStatusResponse,
    GetVariables: GetVariablesResponse,
    Heartbeat: HeartbeatResponse,
    InstallCertificate: InstallCertificateResponse,
    LogStatusNotification: LogStatusNotificationResponse,
    MeterValues: MeterValuesResponse,
    NotifyAllowedEnergyTransfer: NotifyAllowedEnergyTransferResponse,
    NotifyChargingLimit: NotifyChargingLimitResponse,
    NotifyCustomerInformation: NotifyCustomerInformationResponse,
    NotifyDERAlarm: NotifyDERAlarmResponse,
    NotifyDERStartStop: NotifyDERStartStopResponse,
    NotifyDisplayMessages: NotifyDisplayMessagesResponse,
    NotifyEVChargingNeeds: NotifyEVChargingNeedsResponse,
    NotifyEVChargingSchedule: NotifyEVChargingScheduleResponse,
    NotifyEvent: NotifyEventResponse,
    NotifyMonitoringReport: NotifyMonitoringReportResponse,
    NotifyPriorityCharging: NotifyPriorityChargingResponse,
    NotifyReport: NotifyReportResponse,
    NotifySettlement: NotifySettlementResponse,
    NotifyWebPaymentStarted: NotifyWebPaymentStartedResponse,
    OpenPeriodicEventStream: OpenPeriodicEventStreamResponse,
    PublishFirmware: PublishFirmwareResponse,
    PublishFirmwareStatusNotification: PublishFirmwareStatusNotificationResponse,
    PullDynamicScheduleUpdate: PullDynamicScheduleUpdateResponse,
    ReportChargingProfiles: ReportChargingProfilesResponse,
    ReportDERControl: ReportDERControlResponse,
    RequestBatterySwap: RequestBatterySwapResponse,
    RequestStartTransaction: RequestStartTransactionResponse,
    RequestStopTransaction: RequestStopTransactionResponse,
    ReservationStatusUpdate: ReservationStatusUpdateResponse,
    ReserveNow: ReserveNowResponse,
    Reset: ResetResponse,
    SecurityEventNotification: SecurityEventNotificationResponse,
    SendLocalList: SendLocalListResponse,
    SetChargingProfile: SetChargingProfileResponse,
    SetDERControl: SetDERControlResponse,
    SetDefaultTariff: SetDefaultTariffResponse,
    SetDisplayMessage: SetDisplayMessageResponse,
    SetMonitoringBase: SetMonitoringBaseResponse,
    SetMonitoringLevel: SetMonitoringLevelResponse,
    SetNetworkProfile: SetNetworkProfileResponse,
    SetVariableMonitoring: SetVariableMonitoringResponse,
    SetVariables: SetVariablesResponse,
    SignCertificate: SignCertificateResponse,
    StatusNotification: StatusNotificationResponse,
    TransactionEvent: TransactionEventResponse,
    TriggerMessage: TriggerMessageResponse,
    UnlockConnector: UnlockConnectorResponse,
    UnpublishFirmware: UnpublishFirmwareResponse,
    UpdateDynamicSchedule: UpdateDynamicScheduleResponse,
    UpdateFirmware: UpdateFirmwareResponse,
    UsePriorityCharging: UsePriorityChargingResponse,
    VatNumberValidation: VatNumberValidationResponse,
  },
  send: {
    NotifyPeriodicEventStream: NotifyPeriodicEventStreamSend,
  },
};
