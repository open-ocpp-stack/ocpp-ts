// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 1.6
// edition: 2
// archiveSha256: 2a1d80284ca60449e85951fc55bc0538b5d45bd6f97c6d9228745acacb52c11b
// schemaManifestSha256: 566808ca0e5beb77b095224f5b554d0708288082f3a272a6f11c2eb4735a9517

import type { VersionSchemas } from "../schemas.js";
import AuthorizeRequest from "../../../schemas/v16/Authorize.json" with { type: "json" };
import BootNotificationRequest from "../../../schemas/v16/BootNotification.json" with { type: "json" };
import CancelReservationRequest from "../../../schemas/v16/CancelReservation.json" with { type: "json" };
import ChangeAvailabilityRequest from "../../../schemas/v16/ChangeAvailability.json" with { type: "json" };
import ChangeConfigurationRequest from "../../../schemas/v16/ChangeConfiguration.json" with { type: "json" };
import ClearCacheRequest from "../../../schemas/v16/ClearCache.json" with { type: "json" };
import ClearChargingProfileRequest from "../../../schemas/v16/ClearChargingProfile.json" with { type: "json" };
import DataTransferRequest from "../../../schemas/v16/DataTransfer.json" with { type: "json" };
import DiagnosticsStatusNotificationRequest from "../../../schemas/v16/DiagnosticsStatusNotification.json" with { type: "json" };
import FirmwareStatusNotificationRequest from "../../../schemas/v16/FirmwareStatusNotification.json" with { type: "json" };
import GetCompositeScheduleRequest from "../../../schemas/v16/GetCompositeSchedule.json" with { type: "json" };
import GetConfigurationRequest from "../../../schemas/v16/GetConfiguration.json" with { type: "json" };
import GetDiagnosticsRequest from "../../../schemas/v16/GetDiagnostics.json" with { type: "json" };
import GetLocalListVersionRequest from "../../../schemas/v16/GetLocalListVersion.json" with { type: "json" };
import HeartbeatRequest from "../../../schemas/v16/Heartbeat.json" with { type: "json" };
import MeterValuesRequest from "../../../schemas/v16/MeterValues.json" with { type: "json" };
import RemoteStartTransactionRequest from "../../../schemas/v16/RemoteStartTransaction.json" with { type: "json" };
import RemoteStopTransactionRequest from "../../../schemas/v16/RemoteStopTransaction.json" with { type: "json" };
import ReserveNowRequest from "../../../schemas/v16/ReserveNow.json" with { type: "json" };
import ResetRequest from "../../../schemas/v16/Reset.json" with { type: "json" };
import SendLocalListRequest from "../../../schemas/v16/SendLocalList.json" with { type: "json" };
import SetChargingProfileRequest from "../../../schemas/v16/SetChargingProfile.json" with { type: "json" };
import StartTransactionRequest from "../../../schemas/v16/StartTransaction.json" with { type: "json" };
import StatusNotificationRequest from "../../../schemas/v16/StatusNotification.json" with { type: "json" };
import StopTransactionRequest from "../../../schemas/v16/StopTransaction.json" with { type: "json" };
import TriggerMessageRequest from "../../../schemas/v16/TriggerMessage.json" with { type: "json" };
import UnlockConnectorRequest from "../../../schemas/v16/UnlockConnector.json" with { type: "json" };
import UpdateFirmwareRequest from "../../../schemas/v16/UpdateFirmware.json" with { type: "json" };
import AuthorizeResponse from "../../../schemas/v16/AuthorizeResponse.json" with { type: "json" };
import BootNotificationResponse from "../../../schemas/v16/BootNotificationResponse.json" with { type: "json" };
import CancelReservationResponse from "../../../schemas/v16/CancelReservationResponse.json" with { type: "json" };
import ChangeAvailabilityResponse from "../../../schemas/v16/ChangeAvailabilityResponse.json" with { type: "json" };
import ChangeConfigurationResponse from "../../../schemas/v16/ChangeConfigurationResponse.json" with { type: "json" };
import ClearCacheResponse from "../../../schemas/v16/ClearCacheResponse.json" with { type: "json" };
import ClearChargingProfileResponse from "../../../schemas/v16/ClearChargingProfileResponse.json" with { type: "json" };
import DataTransferResponse from "../../../schemas/v16/DataTransferResponse.json" with { type: "json" };
import DiagnosticsStatusNotificationResponse from "../../../schemas/v16/DiagnosticsStatusNotificationResponse.json" with { type: "json" };
import FirmwareStatusNotificationResponse from "../../../schemas/v16/FirmwareStatusNotificationResponse.json" with { type: "json" };
import GetCompositeScheduleResponse from "../../../schemas/v16/GetCompositeScheduleResponse.json" with { type: "json" };
import GetConfigurationResponse from "../../../schemas/v16/GetConfigurationResponse.json" with { type: "json" };
import GetDiagnosticsResponse from "../../../schemas/v16/GetDiagnosticsResponse.json" with { type: "json" };
import GetLocalListVersionResponse from "../../../schemas/v16/GetLocalListVersionResponse.json" with { type: "json" };
import HeartbeatResponse from "../../../schemas/v16/HeartbeatResponse.json" with { type: "json" };
import MeterValuesResponse from "../../../schemas/v16/MeterValuesResponse.json" with { type: "json" };
import RemoteStartTransactionResponse from "../../../schemas/v16/RemoteStartTransactionResponse.json" with { type: "json" };
import RemoteStopTransactionResponse from "../../../schemas/v16/RemoteStopTransactionResponse.json" with { type: "json" };
import ReserveNowResponse from "../../../schemas/v16/ReserveNowResponse.json" with { type: "json" };
import ResetResponse from "../../../schemas/v16/ResetResponse.json" with { type: "json" };
import SendLocalListResponse from "../../../schemas/v16/SendLocalListResponse.json" with { type: "json" };
import SetChargingProfileResponse from "../../../schemas/v16/SetChargingProfileResponse.json" with { type: "json" };
import StartTransactionResponse from "../../../schemas/v16/StartTransactionResponse.json" with { type: "json" };
import StatusNotificationResponse from "../../../schemas/v16/StatusNotificationResponse.json" with { type: "json" };
import StopTransactionResponse from "../../../schemas/v16/StopTransactionResponse.json" with { type: "json" };
import TriggerMessageResponse from "../../../schemas/v16/TriggerMessageResponse.json" with { type: "json" };
import UnlockConnectorResponse from "../../../schemas/v16/UnlockConnectorResponse.json" with { type: "json" };
import UpdateFirmwareResponse from "../../../schemas/v16/UpdateFirmwareResponse.json" with { type: "json" };

export const schemas: VersionSchemas<"1.6"> = {
  version: "1.6",
  request: {
    Authorize: AuthorizeRequest,
    BootNotification: BootNotificationRequest,
    CancelReservation: CancelReservationRequest,
    ChangeAvailability: ChangeAvailabilityRequest,
    ChangeConfiguration: ChangeConfigurationRequest,
    ClearCache: ClearCacheRequest,
    ClearChargingProfile: ClearChargingProfileRequest,
    DataTransfer: DataTransferRequest,
    DiagnosticsStatusNotification: DiagnosticsStatusNotificationRequest,
    FirmwareStatusNotification: FirmwareStatusNotificationRequest,
    GetCompositeSchedule: GetCompositeScheduleRequest,
    GetConfiguration: GetConfigurationRequest,
    GetDiagnostics: GetDiagnosticsRequest,
    GetLocalListVersion: GetLocalListVersionRequest,
    Heartbeat: HeartbeatRequest,
    MeterValues: MeterValuesRequest,
    RemoteStartTransaction: RemoteStartTransactionRequest,
    RemoteStopTransaction: RemoteStopTransactionRequest,
    ReserveNow: ReserveNowRequest,
    Reset: ResetRequest,
    SendLocalList: SendLocalListRequest,
    SetChargingProfile: SetChargingProfileRequest,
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
    ChangeAvailability: ChangeAvailabilityResponse,
    ChangeConfiguration: ChangeConfigurationResponse,
    ClearCache: ClearCacheResponse,
    ClearChargingProfile: ClearChargingProfileResponse,
    DataTransfer: DataTransferResponse,
    DiagnosticsStatusNotification: DiagnosticsStatusNotificationResponse,
    FirmwareStatusNotification: FirmwareStatusNotificationResponse,
    GetCompositeSchedule: GetCompositeScheduleResponse,
    GetConfiguration: GetConfigurationResponse,
    GetDiagnostics: GetDiagnosticsResponse,
    GetLocalListVersion: GetLocalListVersionResponse,
    Heartbeat: HeartbeatResponse,
    MeterValues: MeterValuesResponse,
    RemoteStartTransaction: RemoteStartTransactionResponse,
    RemoteStopTransaction: RemoteStopTransactionResponse,
    ReserveNow: ReserveNowResponse,
    Reset: ResetResponse,
    SendLocalList: SendLocalListResponse,
    SetChargingProfile: SetChargingProfileResponse,
    StartTransaction: StartTransactionResponse,
    StatusNotification: StatusNotificationResponse,
    StopTransaction: StopTransactionResponse,
    TriggerMessage: TriggerMessageResponse,
    UnlockConnector: UnlockConnectorResponse,
    UpdateFirmware: UpdateFirmwareResponse,
  },
  send: {},
};
