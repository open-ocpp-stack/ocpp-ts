// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 1.5
// Schemas derived by this project from the OCPP 1.5 WSDLs, not published by the Open Charge Alliance.
// archiveSha256: 36a50d16109077cfbff47f7e27a080f7e9a4807e4a7e1553a7af28365688a160
// wsdlSha256 (OCPP 1.5/OCPP_CentralSystemService_1.5_FINAL.wsdl.wsdl): fb7ad5464cb3aab7ebc903a7c90dd7462ff07b8de8181c72be9f876c791e2c1d
// wsdlSha256 (OCPP 1.5/OCPP_ChargePointService_1.5_FINAL.wsdl.wsdl): aff848dad98d9216b348181db53c7fb8b1e76305473fa604726f897e92f9b6e5
// derivedSchemaManifestSha256: eb25eed0553bf75a8565fe3918206d67c36ea1db38b797d0c992f6acebb9c844
// specificationDivergencesSha256: 318b3f54c1b3f7503f408166591753bb3b7886604145bfdf86359cb0927aff02

import type { VersionSchemas } from "../schemas.js";
import AuthorizeRequest from "../../../derived-schemas/v15/Authorize.json" with { type: "json" };
import BootNotificationRequest from "../../../derived-schemas/v15/BootNotification.json" with { type: "json" };
import CancelReservationRequest from "../../../derived-schemas/v15/CancelReservation.json" with { type: "json" };
import ChangeAvailabilityRequest from "../../../derived-schemas/v15/ChangeAvailability.json" with { type: "json" };
import ChangeConfigurationRequest from "../../../derived-schemas/v15/ChangeConfiguration.json" with { type: "json" };
import ClearCacheRequest from "../../../derived-schemas/v15/ClearCache.json" with { type: "json" };
import DataTransferRequest from "../../../derived-schemas/v15/DataTransfer.json" with { type: "json" };
import DiagnosticsStatusNotificationRequest from "../../../derived-schemas/v15/DiagnosticsStatusNotification.json" with { type: "json" };
import FirmwareStatusNotificationRequest from "../../../derived-schemas/v15/FirmwareStatusNotification.json" with { type: "json" };
import GetConfigurationRequest from "../../../derived-schemas/v15/GetConfiguration.json" with { type: "json" };
import GetDiagnosticsRequest from "../../../derived-schemas/v15/GetDiagnostics.json" with { type: "json" };
import GetLocalListVersionRequest from "../../../derived-schemas/v15/GetLocalListVersion.json" with { type: "json" };
import HeartbeatRequest from "../../../derived-schemas/v15/Heartbeat.json" with { type: "json" };
import MeterValuesRequest from "../../../derived-schemas/v15/MeterValues.json" with { type: "json" };
import RemoteStartTransactionRequest from "../../../derived-schemas/v15/RemoteStartTransaction.json" with { type: "json" };
import RemoteStopTransactionRequest from "../../../derived-schemas/v15/RemoteStopTransaction.json" with { type: "json" };
import ReserveNowRequest from "../../../derived-schemas/v15/ReserveNow.json" with { type: "json" };
import ResetRequest from "../../../derived-schemas/v15/Reset.json" with { type: "json" };
import SendLocalListRequest from "../../../derived-schemas/v15/SendLocalList.json" with { type: "json" };
import StartTransactionRequest from "../../../derived-schemas/v15/StartTransaction.json" with { type: "json" };
import StatusNotificationRequest from "../../../derived-schemas/v15/StatusNotification.json" with { type: "json" };
import StopTransactionRequest from "../../../derived-schemas/v15/StopTransaction.json" with { type: "json" };
import UnlockConnectorRequest from "../../../derived-schemas/v15/UnlockConnector.json" with { type: "json" };
import UpdateFirmwareRequest from "../../../derived-schemas/v15/UpdateFirmware.json" with { type: "json" };
import AuthorizeResponse from "../../../derived-schemas/v15/AuthorizeResponse.json" with { type: "json" };
import BootNotificationResponse from "../../../derived-schemas/v15/BootNotificationResponse.json" with { type: "json" };
import CancelReservationResponse from "../../../derived-schemas/v15/CancelReservationResponse.json" with { type: "json" };
import ChangeAvailabilityResponse from "../../../derived-schemas/v15/ChangeAvailabilityResponse.json" with { type: "json" };
import ChangeConfigurationResponse from "../../../derived-schemas/v15/ChangeConfigurationResponse.json" with { type: "json" };
import ClearCacheResponse from "../../../derived-schemas/v15/ClearCacheResponse.json" with { type: "json" };
import DataTransferResponse from "../../../derived-schemas/v15/DataTransferResponse.json" with { type: "json" };
import DiagnosticsStatusNotificationResponse from "../../../derived-schemas/v15/DiagnosticsStatusNotificationResponse.json" with { type: "json" };
import FirmwareStatusNotificationResponse from "../../../derived-schemas/v15/FirmwareStatusNotificationResponse.json" with { type: "json" };
import GetConfigurationResponse from "../../../derived-schemas/v15/GetConfigurationResponse.json" with { type: "json" };
import GetDiagnosticsResponse from "../../../derived-schemas/v15/GetDiagnosticsResponse.json" with { type: "json" };
import GetLocalListVersionResponse from "../../../derived-schemas/v15/GetLocalListVersionResponse.json" with { type: "json" };
import HeartbeatResponse from "../../../derived-schemas/v15/HeartbeatResponse.json" with { type: "json" };
import MeterValuesResponse from "../../../derived-schemas/v15/MeterValuesResponse.json" with { type: "json" };
import RemoteStartTransactionResponse from "../../../derived-schemas/v15/RemoteStartTransactionResponse.json" with { type: "json" };
import RemoteStopTransactionResponse from "../../../derived-schemas/v15/RemoteStopTransactionResponse.json" with { type: "json" };
import ReserveNowResponse from "../../../derived-schemas/v15/ReserveNowResponse.json" with { type: "json" };
import ResetResponse from "../../../derived-schemas/v15/ResetResponse.json" with { type: "json" };
import SendLocalListResponse from "../../../derived-schemas/v15/SendLocalListResponse.json" with { type: "json" };
import StartTransactionResponse from "../../../derived-schemas/v15/StartTransactionResponse.json" with { type: "json" };
import StatusNotificationResponse from "../../../derived-schemas/v15/StatusNotificationResponse.json" with { type: "json" };
import StopTransactionResponse from "../../../derived-schemas/v15/StopTransactionResponse.json" with { type: "json" };
import UnlockConnectorResponse from "../../../derived-schemas/v15/UnlockConnectorResponse.json" with { type: "json" };
import UpdateFirmwareResponse from "../../../derived-schemas/v15/UpdateFirmwareResponse.json" with { type: "json" };

/*!
 * JSON schemas derived from the OCPP 1.5 WSDLs, copyright e-laad.nl, by the Open OCPP Stack project. They are not Open Charge Alliance schemas.
 * Attribution and terms: derived-schemas/NOTICE.md and provenance/NOTICE.md of the npm package @open-ocpp-stack/ocpp-ts.
 */
export const schemas: VersionSchemas<"1.5"> = {
  version: "1.5",
  request: {
    Authorize: AuthorizeRequest,
    BootNotification: BootNotificationRequest,
    CancelReservation: CancelReservationRequest,
    ChangeAvailability: ChangeAvailabilityRequest,
    ChangeConfiguration: ChangeConfigurationRequest,
    ClearCache: ClearCacheRequest,
    DataTransfer: DataTransferRequest,
    DiagnosticsStatusNotification: DiagnosticsStatusNotificationRequest,
    FirmwareStatusNotification: FirmwareStatusNotificationRequest,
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
    StartTransaction: StartTransactionRequest,
    StatusNotification: StatusNotificationRequest,
    StopTransaction: StopTransactionRequest,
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
    DataTransfer: DataTransferResponse,
    DiagnosticsStatusNotification: DiagnosticsStatusNotificationResponse,
    FirmwareStatusNotification: FirmwareStatusNotificationResponse,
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
    StartTransaction: StartTransactionResponse,
    StatusNotification: StatusNotificationResponse,
    StopTransaction: StopTransactionResponse,
    UnlockConnector: UnlockConnectorResponse,
    UpdateFirmware: UpdateFirmwareResponse,
  },
  send: {},
  divergences: [
    {
      id: "1.5-change-availability-request-connector-id",
      action: "ChangeAvailability",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.7" },
      schema: { properties: { connectorId: { minimum: 0 } } },
    },
    {
      id: "1.5-change-configuration-request-key",
      action: "ChangeConfiguration",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.9" },
      schema: { properties: { key: { maxLength: 50 } } },
    },
    {
      id: "1.5-change-configuration-request-value",
      action: "ChangeConfiguration",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.9" },
      schema: { properties: { value: { maxLength: 500 } } },
    },
    {
      id: "1.5-data-transfer-request-message-id",
      action: "DataTransfer",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.13" },
      schema: { properties: { messageId: { maxLength: 50 } } },
    },
    {
      id: "1.5-data-transfer-request-vendor-id",
      action: "DataTransfer",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.13" },
      schema: { properties: { vendorId: { maxLength: 255 } } },
    },
    {
      id: "1.5-get-configuration-request-key",
      action: "GetConfiguration",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.19" },
      schema: { properties: { key: { items: { maxLength: 50 } } } },
    },
    {
      id: "1.5-get-configuration-response-configuration-key-key",
      action: "GetConfiguration",
      kind: "response",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "7.22" },
      schema: {
        properties: { configurationKey: { items: { properties: { key: { maxLength: 50 } } } } },
      },
    },
    {
      id: "1.5-get-configuration-response-configuration-key-value",
      action: "GetConfiguration",
      kind: "response",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "7.22" },
      schema: {
        properties: { configurationKey: { items: { properties: { value: { maxLength: 500 } } } } },
      },
    },
    {
      id: "1.5-get-configuration-response-unknown-key",
      action: "GetConfiguration",
      kind: "response",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.20" },
      schema: { properties: { unknownKey: { items: { maxLength: 50 } } } },
    },
    {
      id: "1.5-get-diagnostics-response-file-name",
      action: "GetDiagnostics",
      kind: "response",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.22" },
      schema: { properties: { fileName: { maxLength: 255 } } },
    },
    {
      id: "1.5-meter-values-request-connector-id",
      action: "MeterValues",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.27" },
      schema: { properties: { connectorId: { minimum: 0 } } },
    },
    {
      id: "1.5-remote-start-transaction-request-connector-id",
      action: "RemoteStartTransaction",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.29" },
      schema: { properties: { connectorId: { minimum: 1 } } },
    },
    {
      id: "1.5-reserve-now-request-connector-id",
      action: "ReserveNow",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.33" },
      schema: { properties: { connectorId: { minimum: 0 } } },
    },
    {
      id: "1.5-send-local-list-request-hash",
      action: "SendLocalList",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.37" },
      schema: { properties: { hash: { maxLength: 64 } } },
    },
    {
      id: "1.5-send-local-list-response-hash",
      action: "SendLocalList",
      kind: "response",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.38" },
      schema: { properties: { hash: { maxLength: 64 } } },
    },
    {
      id: "1.5-start-transaction-request-connector-id",
      action: "StartTransaction",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.39" },
      schema: { properties: { connectorId: { minimum: 1 } } },
    },
    {
      id: "1.5-status-notification-request-connector-id",
      action: "StatusNotification",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.41" },
      schema: { properties: { connectorId: { minimum: 0 } } },
    },
    {
      id: "1.5-status-notification-request-info",
      action: "StatusNotification",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.41" },
      schema: { properties: { info: { maxLength: 50 } } },
    },
    {
      id: "1.5-status-notification-request-vendor-error-code",
      action: "StatusNotification",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.41" },
      schema: { properties: { vendorErrorCode: { maxLength: 50 } } },
    },
    {
      id: "1.5-status-notification-request-vendor-id",
      action: "StatusNotification",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.41" },
      schema: { properties: { vendorId: { maxLength: 255 } } },
    },
    {
      id: "1.5-unlock-connector-request-connector-id",
      action: "UnlockConnector",
      kind: "request",
      source: { document: "OCPP 1.5/OCPP 1.5 Specification.pdf", section: "6.45" },
      schema: { properties: { connectorId: { minimum: 1 } } },
    },
  ],
};
