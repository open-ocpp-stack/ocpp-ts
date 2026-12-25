// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 1.6
// edition: 2
// archiveSha256: 2a1d80284ca60449e85951fc55bc0538b5d45bd6f97c6d9228745acacb52c11b
// supplement: security-whitepaper Edition 4
// supplementArchiveSha256: 158b883e8ee712fd80fad3610b69fad355f7831d7a0ccdd996ce6b5452ce6859
// schemaManifestSha256: 64b6644dd1c964785dfacbbba4fc62389becec6b353c310af18229b8621cac26

import type { VersionSchemas } from "../schemas.js";
import AuthorizeRequest from "../../../schemas/v16/Authorize.json" with { type: "json" };
import BootNotificationRequest from "../../../schemas/v16/BootNotification.json" with { type: "json" };
import CancelReservationRequest from "../../../schemas/v16/CancelReservation.json" with { type: "json" };
import CertificateSignedRequest from "../../../schemas/v16/CertificateSigned.json" with { type: "json" };
import ChangeAvailabilityRequest from "../../../schemas/v16/ChangeAvailability.json" with { type: "json" };
import ChangeConfigurationRequest from "../../../schemas/v16/ChangeConfiguration.json" with { type: "json" };
import ClearCacheRequest from "../../../schemas/v16/ClearCache.json" with { type: "json" };
import ClearChargingProfileRequest from "../../../schemas/v16/ClearChargingProfile.json" with { type: "json" };
import DataTransferRequest from "../../../schemas/v16/DataTransfer.json" with { type: "json" };
import DeleteCertificateRequest from "../../../schemas/v16/DeleteCertificate.json" with { type: "json" };
import DiagnosticsStatusNotificationRequest from "../../../schemas/v16/DiagnosticsStatusNotification.json" with { type: "json" };
import ExtendedTriggerMessageRequest from "../../../schemas/v16/ExtendedTriggerMessage.json" with { type: "json" };
import FirmwareStatusNotificationRequest from "../../../schemas/v16/FirmwareStatusNotification.json" with { type: "json" };
import GetCompositeScheduleRequest from "../../../schemas/v16/GetCompositeSchedule.json" with { type: "json" };
import GetConfigurationRequest from "../../../schemas/v16/GetConfiguration.json" with { type: "json" };
import GetDiagnosticsRequest from "../../../schemas/v16/GetDiagnostics.json" with { type: "json" };
import GetInstalledCertificateIdsRequest from "../../../schemas/v16/GetInstalledCertificateIds.json" with { type: "json" };
import GetLocalListVersionRequest from "../../../schemas/v16/GetLocalListVersion.json" with { type: "json" };
import GetLogRequest from "../../../schemas/v16/GetLog.json" with { type: "json" };
import HeartbeatRequest from "../../../schemas/v16/Heartbeat.json" with { type: "json" };
import InstallCertificateRequest from "../../../schemas/v16/InstallCertificate.json" with { type: "json" };
import LogStatusNotificationRequest from "../../../schemas/v16/LogStatusNotification.json" with { type: "json" };
import MeterValuesRequest from "../../../schemas/v16/MeterValues.json" with { type: "json" };
import RemoteStartTransactionRequest from "../../../schemas/v16/RemoteStartTransaction.json" with { type: "json" };
import RemoteStopTransactionRequest from "../../../schemas/v16/RemoteStopTransaction.json" with { type: "json" };
import ReserveNowRequest from "../../../schemas/v16/ReserveNow.json" with { type: "json" };
import ResetRequest from "../../../schemas/v16/Reset.json" with { type: "json" };
import SecurityEventNotificationRequest from "../../../schemas/v16/SecurityEventNotification.json" with { type: "json" };
import SendLocalListRequest from "../../../schemas/v16/SendLocalList.json" with { type: "json" };
import SetChargingProfileRequest from "../../../schemas/v16/SetChargingProfile.json" with { type: "json" };
import SignCertificateRequest from "../../../schemas/v16/SignCertificate.json" with { type: "json" };
import SignedFirmwareStatusNotificationRequest from "../../../schemas/v16/SignedFirmwareStatusNotification.json" with { type: "json" };
import SignedUpdateFirmwareRequest from "../../../schemas/v16/SignedUpdateFirmware.json" with { type: "json" };
import StartTransactionRequest from "../../../schemas/v16/StartTransaction.json" with { type: "json" };
import StatusNotificationRequest from "../../../schemas/v16/StatusNotification.json" with { type: "json" };
import StopTransactionRequest from "../../../schemas/v16/StopTransaction.json" with { type: "json" };
import TriggerMessageRequest from "../../../schemas/v16/TriggerMessage.json" with { type: "json" };
import UnlockConnectorRequest from "../../../schemas/v16/UnlockConnector.json" with { type: "json" };
import UpdateFirmwareRequest from "../../../schemas/v16/UpdateFirmware.json" with { type: "json" };
import AuthorizeResponse from "../../../schemas/v16/AuthorizeResponse.json" with { type: "json" };
import BootNotificationResponse from "../../../schemas/v16/BootNotificationResponse.json" with { type: "json" };
import CancelReservationResponse from "../../../schemas/v16/CancelReservationResponse.json" with { type: "json" };
import CertificateSignedResponse from "../../../schemas/v16/CertificateSignedResponse.json" with { type: "json" };
import ChangeAvailabilityResponse from "../../../schemas/v16/ChangeAvailabilityResponse.json" with { type: "json" };
import ChangeConfigurationResponse from "../../../schemas/v16/ChangeConfigurationResponse.json" with { type: "json" };
import ClearCacheResponse from "../../../schemas/v16/ClearCacheResponse.json" with { type: "json" };
import ClearChargingProfileResponse from "../../../schemas/v16/ClearChargingProfileResponse.json" with { type: "json" };
import DataTransferResponse from "../../../schemas/v16/DataTransferResponse.json" with { type: "json" };
import DeleteCertificateResponse from "../../../schemas/v16/DeleteCertificateResponse.json" with { type: "json" };
import DiagnosticsStatusNotificationResponse from "../../../schemas/v16/DiagnosticsStatusNotificationResponse.json" with { type: "json" };
import ExtendedTriggerMessageResponse from "../../../schemas/v16/ExtendedTriggerMessageResponse.json" with { type: "json" };
import FirmwareStatusNotificationResponse from "../../../schemas/v16/FirmwareStatusNotificationResponse.json" with { type: "json" };
import GetCompositeScheduleResponse from "../../../schemas/v16/GetCompositeScheduleResponse.json" with { type: "json" };
import GetConfigurationResponse from "../../../schemas/v16/GetConfigurationResponse.json" with { type: "json" };
import GetDiagnosticsResponse from "../../../schemas/v16/GetDiagnosticsResponse.json" with { type: "json" };
import GetInstalledCertificateIdsResponse from "../../../schemas/v16/GetInstalledCertificateIdsResponse.json" with { type: "json" };
import GetLocalListVersionResponse from "../../../schemas/v16/GetLocalListVersionResponse.json" with { type: "json" };
import GetLogResponse from "../../../schemas/v16/GetLogResponse.json" with { type: "json" };
import HeartbeatResponse from "../../../schemas/v16/HeartbeatResponse.json" with { type: "json" };
import InstallCertificateResponse from "../../../schemas/v16/InstallCertificateResponse.json" with { type: "json" };
import LogStatusNotificationResponse from "../../../schemas/v16/LogStatusNotificationResponse.json" with { type: "json" };
import MeterValuesResponse from "../../../schemas/v16/MeterValuesResponse.json" with { type: "json" };
import RemoteStartTransactionResponse from "../../../schemas/v16/RemoteStartTransactionResponse.json" with { type: "json" };
import RemoteStopTransactionResponse from "../../../schemas/v16/RemoteStopTransactionResponse.json" with { type: "json" };
import ReserveNowResponse from "../../../schemas/v16/ReserveNowResponse.json" with { type: "json" };
import ResetResponse from "../../../schemas/v16/ResetResponse.json" with { type: "json" };
import SecurityEventNotificationResponse from "../../../schemas/v16/SecurityEventNotificationResponse.json" with { type: "json" };
import SendLocalListResponse from "../../../schemas/v16/SendLocalListResponse.json" with { type: "json" };
import SetChargingProfileResponse from "../../../schemas/v16/SetChargingProfileResponse.json" with { type: "json" };
import SignCertificateResponse from "../../../schemas/v16/SignCertificateResponse.json" with { type: "json" };
import SignedFirmwareStatusNotificationResponse from "../../../schemas/v16/SignedFirmwareStatusNotificationResponse.json" with { type: "json" };
import SignedUpdateFirmwareResponse from "../../../schemas/v16/SignedUpdateFirmwareResponse.json" with { type: "json" };
import StartTransactionResponse from "../../../schemas/v16/StartTransactionResponse.json" with { type: "json" };
import StatusNotificationResponse from "../../../schemas/v16/StatusNotificationResponse.json" with { type: "json" };
import StopTransactionResponse from "../../../schemas/v16/StopTransactionResponse.json" with { type: "json" };
import TriggerMessageResponse from "../../../schemas/v16/TriggerMessageResponse.json" with { type: "json" };
import UnlockConnectorResponse from "../../../schemas/v16/UnlockConnectorResponse.json" with { type: "json" };
import UpdateFirmwareResponse from "../../../schemas/v16/UpdateFirmwareResponse.json" with { type: "json" };

/*!
 * OCPP 1.6 JSON schemas, published by the Open Charge Alliance (https://openchargealliance.org).
 * Security Whitepaper schemas: copyright 2026 Open Charge Alliance, CC BY-ND 4.0 (https://creativecommons.org/licenses/by-nd/4.0/).
 * Attribution and terms: schemas/NOTICE.md and provenance/NOTICE.md of the npm package @open-ocpp-stack/ocpp-ts.
 */
export const schemas: VersionSchemas<"1.6"> = {
  version: "1.6",
  request: {
    Authorize: AuthorizeRequest,
    BootNotification: BootNotificationRequest,
    CancelReservation: CancelReservationRequest,
    CertificateSigned: CertificateSignedRequest,
    ChangeAvailability: ChangeAvailabilityRequest,
    ChangeConfiguration: ChangeConfigurationRequest,
    ClearCache: ClearCacheRequest,
    ClearChargingProfile: ClearChargingProfileRequest,
    DataTransfer: DataTransferRequest,
    DeleteCertificate: DeleteCertificateRequest,
    DiagnosticsStatusNotification: DiagnosticsStatusNotificationRequest,
    ExtendedTriggerMessage: ExtendedTriggerMessageRequest,
    FirmwareStatusNotification: FirmwareStatusNotificationRequest,
    GetCompositeSchedule: GetCompositeScheduleRequest,
    GetConfiguration: GetConfigurationRequest,
    GetDiagnostics: GetDiagnosticsRequest,
    GetInstalledCertificateIds: GetInstalledCertificateIdsRequest,
    GetLocalListVersion: GetLocalListVersionRequest,
    GetLog: GetLogRequest,
    Heartbeat: HeartbeatRequest,
    InstallCertificate: InstallCertificateRequest,
    LogStatusNotification: LogStatusNotificationRequest,
    MeterValues: MeterValuesRequest,
    RemoteStartTransaction: RemoteStartTransactionRequest,
    RemoteStopTransaction: RemoteStopTransactionRequest,
    ReserveNow: ReserveNowRequest,
    Reset: ResetRequest,
    SecurityEventNotification: SecurityEventNotificationRequest,
    SendLocalList: SendLocalListRequest,
    SetChargingProfile: SetChargingProfileRequest,
    SignCertificate: SignCertificateRequest,
    SignedFirmwareStatusNotification: SignedFirmwareStatusNotificationRequest,
    SignedUpdateFirmware: SignedUpdateFirmwareRequest,
    StartTransaction: StartTransactionRequest,
    StatusNotification: StatusNotificationRequest,
    StopTransaction: StopTransactionRequest,
    TriggerMessage: TriggerMessageRequest,
    UnlockConnector: UnlockConnectorRequest,
    UpdateFirmware: UpdateFirmwareRequest,
  },
  response: {
    Authorize: AuthorizeResponse,
    BootNotification: BootNotificationResponse,
    CancelReservation: CancelReservationResponse,
    CertificateSigned: CertificateSignedResponse,
    ChangeAvailability: ChangeAvailabilityResponse,
    ChangeConfiguration: ChangeConfigurationResponse,
    ClearCache: ClearCacheResponse,
    ClearChargingProfile: ClearChargingProfileResponse,
    DataTransfer: DataTransferResponse,
    DeleteCertificate: DeleteCertificateResponse,
    DiagnosticsStatusNotification: DiagnosticsStatusNotificationResponse,
    ExtendedTriggerMessage: ExtendedTriggerMessageResponse,
    FirmwareStatusNotification: FirmwareStatusNotificationResponse,
    GetCompositeSchedule: GetCompositeScheduleResponse,
    GetConfiguration: GetConfigurationResponse,
    GetDiagnostics: GetDiagnosticsResponse,
    GetInstalledCertificateIds: GetInstalledCertificateIdsResponse,
    GetLocalListVersion: GetLocalListVersionResponse,
    GetLog: GetLogResponse,
    Heartbeat: HeartbeatResponse,
    InstallCertificate: InstallCertificateResponse,
    LogStatusNotification: LogStatusNotificationResponse,
    MeterValues: MeterValuesResponse,
    RemoteStartTransaction: RemoteStartTransactionResponse,
    RemoteStopTransaction: RemoteStopTransactionResponse,
    ReserveNow: ReserveNowResponse,
    Reset: ResetResponse,
    SecurityEventNotification: SecurityEventNotificationResponse,
    SendLocalList: SendLocalListResponse,
    SetChargingProfile: SetChargingProfileResponse,
    SignCertificate: SignCertificateResponse,
    SignedFirmwareStatusNotification: SignedFirmwareStatusNotificationResponse,
    SignedUpdateFirmware: SignedUpdateFirmwareResponse,
    StartTransaction: StartTransactionResponse,
    StatusNotification: StatusNotificationResponse,
    StopTransaction: StopTransactionResponse,
    TriggerMessage: TriggerMessageResponse,
    UnlockConnector: UnlockConnectorResponse,
    UpdateFirmware: UpdateFirmwareResponse,
  },
  send: {},
};
