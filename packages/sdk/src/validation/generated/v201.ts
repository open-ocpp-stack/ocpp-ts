// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 2.0.1
// edition: 4
// archiveSha256: b9d4f2aa7a8064662b5bf68108b73dd91dc6279bcdb6033fed1bd31563c98109
// schemaManifestSha256: 64b6644dd1c964785dfacbbba4fc62389becec6b353c310af18229b8621cac26

import type { VersionSchemas } from "../schemas.js";
import AuthorizeRequest from "../../../schemas/v201/AuthorizeRequest.json" with { type: "json" };
import BootNotificationRequest from "../../../schemas/v201/BootNotificationRequest.json" with { type: "json" };
import CancelReservationRequest from "../../../schemas/v201/CancelReservationRequest.json" with { type: "json" };
import CertificateSignedRequest from "../../../schemas/v201/CertificateSignedRequest.json" with { type: "json" };
import ChangeAvailabilityRequest from "../../../schemas/v201/ChangeAvailabilityRequest.json" with { type: "json" };
import ClearCacheRequest from "../../../schemas/v201/ClearCacheRequest.json" with { type: "json" };
import ClearChargingProfileRequest from "../../../schemas/v201/ClearChargingProfileRequest.json" with { type: "json" };
import ClearDisplayMessageRequest from "../../../schemas/v201/ClearDisplayMessageRequest.json" with { type: "json" };
import ClearVariableMonitoringRequest from "../../../schemas/v201/ClearVariableMonitoringRequest.json" with { type: "json" };
import ClearedChargingLimitRequest from "../../../schemas/v201/ClearedChargingLimitRequest.json" with { type: "json" };
import CostUpdatedRequest from "../../../schemas/v201/CostUpdatedRequest.json" with { type: "json" };
import CustomerInformationRequest from "../../../schemas/v201/CustomerInformationRequest.json" with { type: "json" };
import DataTransferRequest from "../../../schemas/v201/DataTransferRequest.json" with { type: "json" };
import DeleteCertificateRequest from "../../../schemas/v201/DeleteCertificateRequest.json" with { type: "json" };
import FirmwareStatusNotificationRequest from "../../../schemas/v201/FirmwareStatusNotificationRequest.json" with { type: "json" };
import Get15118EVCertificateRequest from "../../../schemas/v201/Get15118EVCertificateRequest.json" with { type: "json" };
import GetBaseReportRequest from "../../../schemas/v201/GetBaseReportRequest.json" with { type: "json" };
import GetCertificateStatusRequest from "../../../schemas/v201/GetCertificateStatusRequest.json" with { type: "json" };
import GetChargingProfilesRequest from "../../../schemas/v201/GetChargingProfilesRequest.json" with { type: "json" };
import GetCompositeScheduleRequest from "../../../schemas/v201/GetCompositeScheduleRequest.json" with { type: "json" };
import GetDisplayMessagesRequest from "../../../schemas/v201/GetDisplayMessagesRequest.json" with { type: "json" };
import GetInstalledCertificateIdsRequest from "../../../schemas/v201/GetInstalledCertificateIdsRequest.json" with { type: "json" };
import GetLocalListVersionRequest from "../../../schemas/v201/GetLocalListVersionRequest.json" with { type: "json" };
import GetLogRequest from "../../../schemas/v201/GetLogRequest.json" with { type: "json" };
import GetMonitoringReportRequest from "../../../schemas/v201/GetMonitoringReportRequest.json" with { type: "json" };
import GetReportRequest from "../../../schemas/v201/GetReportRequest.json" with { type: "json" };
import GetTransactionStatusRequest from "../../../schemas/v201/GetTransactionStatusRequest.json" with { type: "json" };
import GetVariablesRequest from "../../../schemas/v201/GetVariablesRequest.json" with { type: "json" };
import HeartbeatRequest from "../../../schemas/v201/HeartbeatRequest.json" with { type: "json" };
import InstallCertificateRequest from "../../../schemas/v201/InstallCertificateRequest.json" with { type: "json" };
import LogStatusNotificationRequest from "../../../schemas/v201/LogStatusNotificationRequest.json" with { type: "json" };
import MeterValuesRequest from "../../../schemas/v201/MeterValuesRequest.json" with { type: "json" };
import NotifyChargingLimitRequest from "../../../schemas/v201/NotifyChargingLimitRequest.json" with { type: "json" };
import NotifyCustomerInformationRequest from "../../../schemas/v201/NotifyCustomerInformationRequest.json" with { type: "json" };
import NotifyDisplayMessagesRequest from "../../../schemas/v201/NotifyDisplayMessagesRequest.json" with { type: "json" };
import NotifyEVChargingNeedsRequest from "../../../schemas/v201/NotifyEVChargingNeedsRequest.json" with { type: "json" };
import NotifyEVChargingScheduleRequest from "../../../schemas/v201/NotifyEVChargingScheduleRequest.json" with { type: "json" };
import NotifyEventRequest from "../../../schemas/v201/NotifyEventRequest.json" with { type: "json" };
import NotifyMonitoringReportRequest from "../../../schemas/v201/NotifyMonitoringReportRequest.json" with { type: "json" };
import NotifyReportRequest from "../../../schemas/v201/NotifyReportRequest.json" with { type: "json" };
import PublishFirmwareRequest from "../../../schemas/v201/PublishFirmwareRequest.json" with { type: "json" };
import PublishFirmwareStatusNotificationRequest from "../../../schemas/v201/PublishFirmwareStatusNotificationRequest.json" with { type: "json" };
import ReportChargingProfilesRequest from "../../../schemas/v201/ReportChargingProfilesRequest.json" with { type: "json" };
import RequestStartTransactionRequest from "../../../schemas/v201/RequestStartTransactionRequest.json" with { type: "json" };
import RequestStopTransactionRequest from "../../../schemas/v201/RequestStopTransactionRequest.json" with { type: "json" };
import ReservationStatusUpdateRequest from "../../../schemas/v201/ReservationStatusUpdateRequest.json" with { type: "json" };
import ReserveNowRequest from "../../../schemas/v201/ReserveNowRequest.json" with { type: "json" };
import ResetRequest from "../../../schemas/v201/ResetRequest.json" with { type: "json" };
import SecurityEventNotificationRequest from "../../../schemas/v201/SecurityEventNotificationRequest.json" with { type: "json" };
import SendLocalListRequest from "../../../schemas/v201/SendLocalListRequest.json" with { type: "json" };
import SetChargingProfileRequest from "../../../schemas/v201/SetChargingProfileRequest.json" with { type: "json" };
import SetDisplayMessageRequest from "../../../schemas/v201/SetDisplayMessageRequest.json" with { type: "json" };
import SetMonitoringBaseRequest from "../../../schemas/v201/SetMonitoringBaseRequest.json" with { type: "json" };
import SetMonitoringLevelRequest from "../../../schemas/v201/SetMonitoringLevelRequest.json" with { type: "json" };
import SetNetworkProfileRequest from "../../../schemas/v201/SetNetworkProfileRequest.json" with { type: "json" };
import SetVariableMonitoringRequest from "../../../schemas/v201/SetVariableMonitoringRequest.json" with { type: "json" };
import SetVariablesRequest from "../../../schemas/v201/SetVariablesRequest.json" with { type: "json" };
import SignCertificateRequest from "../../../schemas/v201/SignCertificateRequest.json" with { type: "json" };
import StatusNotificationRequest from "../../../schemas/v201/StatusNotificationRequest.json" with { type: "json" };
import TransactionEventRequest from "../../../schemas/v201/TransactionEventRequest.json" with { type: "json" };
import TriggerMessageRequest from "../../../schemas/v201/TriggerMessageRequest.json" with { type: "json" };
import UnlockConnectorRequest from "../../../schemas/v201/UnlockConnectorRequest.json" with { type: "json" };
import UnpublishFirmwareRequest from "../../../schemas/v201/UnpublishFirmwareRequest.json" with { type: "json" };
import UpdateFirmwareRequest from "../../../schemas/v201/UpdateFirmwareRequest.json" with { type: "json" };
import AuthorizeResponse from "../../../schemas/v201/AuthorizeResponse.json" with { type: "json" };
import BootNotificationResponse from "../../../schemas/v201/BootNotificationResponse.json" with { type: "json" };
import CancelReservationResponse from "../../../schemas/v201/CancelReservationResponse.json" with { type: "json" };
import CertificateSignedResponse from "../../../schemas/v201/CertificateSignedResponse.json" with { type: "json" };
import ChangeAvailabilityResponse from "../../../schemas/v201/ChangeAvailabilityResponse.json" with { type: "json" };
import ClearCacheResponse from "../../../schemas/v201/ClearCacheResponse.json" with { type: "json" };
import ClearChargingProfileResponse from "../../../schemas/v201/ClearChargingProfileResponse.json" with { type: "json" };
import ClearDisplayMessageResponse from "../../../schemas/v201/ClearDisplayMessageResponse.json" with { type: "json" };
import ClearVariableMonitoringResponse from "../../../schemas/v201/ClearVariableMonitoringResponse.json" with { type: "json" };
import ClearedChargingLimitResponse from "../../../schemas/v201/ClearedChargingLimitResponse.json" with { type: "json" };
import CostUpdatedResponse from "../../../schemas/v201/CostUpdatedResponse.json" with { type: "json" };
import CustomerInformationResponse from "../../../schemas/v201/CustomerInformationResponse.json" with { type: "json" };
import DataTransferResponse from "../../../schemas/v201/DataTransferResponse.json" with { type: "json" };
import DeleteCertificateResponse from "../../../schemas/v201/DeleteCertificateResponse.json" with { type: "json" };
import FirmwareStatusNotificationResponse from "../../../schemas/v201/FirmwareStatusNotificationResponse.json" with { type: "json" };
import Get15118EVCertificateResponse from "../../../schemas/v201/Get15118EVCertificateResponse.json" with { type: "json" };
import GetBaseReportResponse from "../../../schemas/v201/GetBaseReportResponse.json" with { type: "json" };
import GetCertificateStatusResponse from "../../../schemas/v201/GetCertificateStatusResponse.json" with { type: "json" };
import GetChargingProfilesResponse from "../../../schemas/v201/GetChargingProfilesResponse.json" with { type: "json" };
import GetCompositeScheduleResponse from "../../../schemas/v201/GetCompositeScheduleResponse.json" with { type: "json" };
import GetDisplayMessagesResponse from "../../../schemas/v201/GetDisplayMessagesResponse.json" with { type: "json" };
import GetInstalledCertificateIdsResponse from "../../../schemas/v201/GetInstalledCertificateIdsResponse.json" with { type: "json" };
import GetLocalListVersionResponse from "../../../schemas/v201/GetLocalListVersionResponse.json" with { type: "json" };
import GetLogResponse from "../../../schemas/v201/GetLogResponse.json" with { type: "json" };
import GetMonitoringReportResponse from "../../../schemas/v201/GetMonitoringReportResponse.json" with { type: "json" };
import GetReportResponse from "../../../schemas/v201/GetReportResponse.json" with { type: "json" };
import GetTransactionStatusResponse from "../../../schemas/v201/GetTransactionStatusResponse.json" with { type: "json" };
import GetVariablesResponse from "../../../schemas/v201/GetVariablesResponse.json" with { type: "json" };
import HeartbeatResponse from "../../../schemas/v201/HeartbeatResponse.json" with { type: "json" };
import InstallCertificateResponse from "../../../schemas/v201/InstallCertificateResponse.json" with { type: "json" };
import LogStatusNotificationResponse from "../../../schemas/v201/LogStatusNotificationResponse.json" with { type: "json" };
import MeterValuesResponse from "../../../schemas/v201/MeterValuesResponse.json" with { type: "json" };
import NotifyChargingLimitResponse from "../../../schemas/v201/NotifyChargingLimitResponse.json" with { type: "json" };
import NotifyCustomerInformationResponse from "../../../schemas/v201/NotifyCustomerInformationResponse.json" with { type: "json" };
import NotifyDisplayMessagesResponse from "../../../schemas/v201/NotifyDisplayMessagesResponse.json" with { type: "json" };
import NotifyEVChargingNeedsResponse from "../../../schemas/v201/NotifyEVChargingNeedsResponse.json" with { type: "json" };
import NotifyEVChargingScheduleResponse from "../../../schemas/v201/NotifyEVChargingScheduleResponse.json" with { type: "json" };
import NotifyEventResponse from "../../../schemas/v201/NotifyEventResponse.json" with { type: "json" };
import NotifyMonitoringReportResponse from "../../../schemas/v201/NotifyMonitoringReportResponse.json" with { type: "json" };
import NotifyReportResponse from "../../../schemas/v201/NotifyReportResponse.json" with { type: "json" };
import PublishFirmwareResponse from "../../../schemas/v201/PublishFirmwareResponse.json" with { type: "json" };
import PublishFirmwareStatusNotificationResponse from "../../../schemas/v201/PublishFirmwareStatusNotificationResponse.json" with { type: "json" };
import ReportChargingProfilesResponse from "../../../schemas/v201/ReportChargingProfilesResponse.json" with { type: "json" };
import RequestStartTransactionResponse from "../../../schemas/v201/RequestStartTransactionResponse.json" with { type: "json" };
import RequestStopTransactionResponse from "../../../schemas/v201/RequestStopTransactionResponse.json" with { type: "json" };
import ReservationStatusUpdateResponse from "../../../schemas/v201/ReservationStatusUpdateResponse.json" with { type: "json" };
import ReserveNowResponse from "../../../schemas/v201/ReserveNowResponse.json" with { type: "json" };
import ResetResponse from "../../../schemas/v201/ResetResponse.json" with { type: "json" };
import SecurityEventNotificationResponse from "../../../schemas/v201/SecurityEventNotificationResponse.json" with { type: "json" };
import SendLocalListResponse from "../../../schemas/v201/SendLocalListResponse.json" with { type: "json" };
import SetChargingProfileResponse from "../../../schemas/v201/SetChargingProfileResponse.json" with { type: "json" };
import SetDisplayMessageResponse from "../../../schemas/v201/SetDisplayMessageResponse.json" with { type: "json" };
import SetMonitoringBaseResponse from "../../../schemas/v201/SetMonitoringBaseResponse.json" with { type: "json" };
import SetMonitoringLevelResponse from "../../../schemas/v201/SetMonitoringLevelResponse.json" with { type: "json" };
import SetNetworkProfileResponse from "../../../schemas/v201/SetNetworkProfileResponse.json" with { type: "json" };
import SetVariableMonitoringResponse from "../../../schemas/v201/SetVariableMonitoringResponse.json" with { type: "json" };
import SetVariablesResponse from "../../../schemas/v201/SetVariablesResponse.json" with { type: "json" };
import SignCertificateResponse from "../../../schemas/v201/SignCertificateResponse.json" with { type: "json" };
import StatusNotificationResponse from "../../../schemas/v201/StatusNotificationResponse.json" with { type: "json" };
import TransactionEventResponse from "../../../schemas/v201/TransactionEventResponse.json" with { type: "json" };
import TriggerMessageResponse from "../../../schemas/v201/TriggerMessageResponse.json" with { type: "json" };
import UnlockConnectorResponse from "../../../schemas/v201/UnlockConnectorResponse.json" with { type: "json" };
import UnpublishFirmwareResponse from "../../../schemas/v201/UnpublishFirmwareResponse.json" with { type: "json" };
import UpdateFirmwareResponse from "../../../schemas/v201/UpdateFirmwareResponse.json" with { type: "json" };

/*!
 * OCPP 2.0.1 JSON schemas, published by the Open Charge Alliance (https://openchargealliance.org).
 * Attribution and terms: schemas/NOTICE.md and provenance/NOTICE.md of the npm package @open-ocpp-stack/ocpp-ts.
 */
export const schemas: VersionSchemas<"2.0.1"> = {
  version: "2.0.1",
  request: {
    Authorize: AuthorizeRequest,
    BootNotification: BootNotificationRequest,
    CancelReservation: CancelReservationRequest,
    CertificateSigned: CertificateSignedRequest,
    ChangeAvailability: ChangeAvailabilityRequest,
    ClearCache: ClearCacheRequest,
    ClearChargingProfile: ClearChargingProfileRequest,
    ClearDisplayMessage: ClearDisplayMessageRequest,
    ClearVariableMonitoring: ClearVariableMonitoringRequest,
    ClearedChargingLimit: ClearedChargingLimitRequest,
    CostUpdated: CostUpdatedRequest,
    CustomerInformation: CustomerInformationRequest,
    DataTransfer: DataTransferRequest,
    DeleteCertificate: DeleteCertificateRequest,
    FirmwareStatusNotification: FirmwareStatusNotificationRequest,
    Get15118EVCertificate: Get15118EVCertificateRequest,
    GetBaseReport: GetBaseReportRequest,
    GetCertificateStatus: GetCertificateStatusRequest,
    GetChargingProfiles: GetChargingProfilesRequest,
    GetCompositeSchedule: GetCompositeScheduleRequest,
    GetDisplayMessages: GetDisplayMessagesRequest,
    GetInstalledCertificateIds: GetInstalledCertificateIdsRequest,
    GetLocalListVersion: GetLocalListVersionRequest,
    GetLog: GetLogRequest,
    GetMonitoringReport: GetMonitoringReportRequest,
    GetReport: GetReportRequest,
    GetTransactionStatus: GetTransactionStatusRequest,
    GetVariables: GetVariablesRequest,
    Heartbeat: HeartbeatRequest,
    InstallCertificate: InstallCertificateRequest,
    LogStatusNotification: LogStatusNotificationRequest,
    MeterValues: MeterValuesRequest,
    NotifyChargingLimit: NotifyChargingLimitRequest,
    NotifyCustomerInformation: NotifyCustomerInformationRequest,
    NotifyDisplayMessages: NotifyDisplayMessagesRequest,
    NotifyEVChargingNeeds: NotifyEVChargingNeedsRequest,
    NotifyEVChargingSchedule: NotifyEVChargingScheduleRequest,
    NotifyEvent: NotifyEventRequest,
    NotifyMonitoringReport: NotifyMonitoringReportRequest,
    NotifyReport: NotifyReportRequest,
    PublishFirmware: PublishFirmwareRequest,
    PublishFirmwareStatusNotification: PublishFirmwareStatusNotificationRequest,
    ReportChargingProfiles: ReportChargingProfilesRequest,
    RequestStartTransaction: RequestStartTransactionRequest,
    RequestStopTransaction: RequestStopTransactionRequest,
    ReservationStatusUpdate: ReservationStatusUpdateRequest,
    ReserveNow: ReserveNowRequest,
    Reset: ResetRequest,
    SecurityEventNotification: SecurityEventNotificationRequest,
    SendLocalList: SendLocalListRequest,
    SetChargingProfile: SetChargingProfileRequest,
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
    UpdateFirmware: UpdateFirmwareRequest,
  },
  response: {
    Authorize: AuthorizeResponse,
    BootNotification: BootNotificationResponse,
    CancelReservation: CancelReservationResponse,
    CertificateSigned: CertificateSignedResponse,
    ChangeAvailability: ChangeAvailabilityResponse,
    ClearCache: ClearCacheResponse,
    ClearChargingProfile: ClearChargingProfileResponse,
    ClearDisplayMessage: ClearDisplayMessageResponse,
    ClearVariableMonitoring: ClearVariableMonitoringResponse,
    ClearedChargingLimit: ClearedChargingLimitResponse,
    CostUpdated: CostUpdatedResponse,
    CustomerInformation: CustomerInformationResponse,
    DataTransfer: DataTransferResponse,
    DeleteCertificate: DeleteCertificateResponse,
    FirmwareStatusNotification: FirmwareStatusNotificationResponse,
    Get15118EVCertificate: Get15118EVCertificateResponse,
    GetBaseReport: GetBaseReportResponse,
    GetCertificateStatus: GetCertificateStatusResponse,
    GetChargingProfiles: GetChargingProfilesResponse,
    GetCompositeSchedule: GetCompositeScheduleResponse,
    GetDisplayMessages: GetDisplayMessagesResponse,
    GetInstalledCertificateIds: GetInstalledCertificateIdsResponse,
    GetLocalListVersion: GetLocalListVersionResponse,
    GetLog: GetLogResponse,
    GetMonitoringReport: GetMonitoringReportResponse,
    GetReport: GetReportResponse,
    GetTransactionStatus: GetTransactionStatusResponse,
    GetVariables: GetVariablesResponse,
    Heartbeat: HeartbeatResponse,
    InstallCertificate: InstallCertificateResponse,
    LogStatusNotification: LogStatusNotificationResponse,
    MeterValues: MeterValuesResponse,
    NotifyChargingLimit: NotifyChargingLimitResponse,
    NotifyCustomerInformation: NotifyCustomerInformationResponse,
    NotifyDisplayMessages: NotifyDisplayMessagesResponse,
    NotifyEVChargingNeeds: NotifyEVChargingNeedsResponse,
    NotifyEVChargingSchedule: NotifyEVChargingScheduleResponse,
    NotifyEvent: NotifyEventResponse,
    NotifyMonitoringReport: NotifyMonitoringReportResponse,
    NotifyReport: NotifyReportResponse,
    PublishFirmware: PublishFirmwareResponse,
    PublishFirmwareStatusNotification: PublishFirmwareStatusNotificationResponse,
    ReportChargingProfiles: ReportChargingProfilesResponse,
    RequestStartTransaction: RequestStartTransactionResponse,
    RequestStopTransaction: RequestStopTransactionResponse,
    ReservationStatusUpdate: ReservationStatusUpdateResponse,
    ReserveNow: ReserveNowResponse,
    Reset: ResetResponse,
    SecurityEventNotification: SecurityEventNotificationResponse,
    SendLocalList: SendLocalListResponse,
    SetChargingProfile: SetChargingProfileResponse,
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
    UpdateFirmware: UpdateFirmwareResponse,
  },
  send: {},
};
