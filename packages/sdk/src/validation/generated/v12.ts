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
// specificationDivergencesSha256: 318b3f54c1b3f7503f408166591753bb3b7886604145bfdf86359cb0927aff02

import type { VersionSchemas } from "../schemas.js";
import AuthorizeRequest from "../../../derived-schemas/v12/Authorize.json" with { type: "json" };
import BootNotificationRequest from "../../../derived-schemas/v12/BootNotification.json" with { type: "json" };
import ChangeAvailabilityRequest from "../../../derived-schemas/v12/ChangeAvailability.json" with { type: "json" };
import ChangeConfigurationRequest from "../../../derived-schemas/v12/ChangeConfiguration.json" with { type: "json" };
import ClearCacheRequest from "../../../derived-schemas/v12/ClearCache.json" with { type: "json" };
import DiagnosticsStatusNotificationRequest from "../../../derived-schemas/v12/DiagnosticsStatusNotification.json" with { type: "json" };
import FirmwareStatusNotificationRequest from "../../../derived-schemas/v12/FirmwareStatusNotification.json" with { type: "json" };
import GetDiagnosticsRequest from "../../../derived-schemas/v12/GetDiagnostics.json" with { type: "json" };
import HeartbeatRequest from "../../../derived-schemas/v12/Heartbeat.json" with { type: "json" };
import MeterValuesRequest from "../../../derived-schemas/v12/MeterValues.json" with { type: "json" };
import RemoteStartTransactionRequest from "../../../derived-schemas/v12/RemoteStartTransaction.json" with { type: "json" };
import RemoteStopTransactionRequest from "../../../derived-schemas/v12/RemoteStopTransaction.json" with { type: "json" };
import ResetRequest from "../../../derived-schemas/v12/Reset.json" with { type: "json" };
import StartTransactionRequest from "../../../derived-schemas/v12/StartTransaction.json" with { type: "json" };
import StatusNotificationRequest from "../../../derived-schemas/v12/StatusNotification.json" with { type: "json" };
import StopTransactionRequest from "../../../derived-schemas/v12/StopTransaction.json" with { type: "json" };
import UnlockConnectorRequest from "../../../derived-schemas/v12/UnlockConnector.json" with { type: "json" };
import UpdateFirmwareRequest from "../../../derived-schemas/v12/UpdateFirmware.json" with { type: "json" };
import AuthorizeResponse from "../../../derived-schemas/v12/AuthorizeResponse.json" with { type: "json" };
import BootNotificationResponse from "../../../derived-schemas/v12/BootNotificationResponse.json" with { type: "json" };
import ChangeAvailabilityResponse from "../../../derived-schemas/v12/ChangeAvailabilityResponse.json" with { type: "json" };
import ChangeConfigurationResponse from "../../../derived-schemas/v12/ChangeConfigurationResponse.json" with { type: "json" };
import ClearCacheResponse from "../../../derived-schemas/v12/ClearCacheResponse.json" with { type: "json" };
import DiagnosticsStatusNotificationResponse from "../../../derived-schemas/v12/DiagnosticsStatusNotificationResponse.json" with { type: "json" };
import FirmwareStatusNotificationResponse from "../../../derived-schemas/v12/FirmwareStatusNotificationResponse.json" with { type: "json" };
import GetDiagnosticsResponse from "../../../derived-schemas/v12/GetDiagnosticsResponse.json" with { type: "json" };
import HeartbeatResponse from "../../../derived-schemas/v12/HeartbeatResponse.json" with { type: "json" };
import MeterValuesResponse from "../../../derived-schemas/v12/MeterValuesResponse.json" with { type: "json" };
import RemoteStartTransactionResponse from "../../../derived-schemas/v12/RemoteStartTransactionResponse.json" with { type: "json" };
import RemoteStopTransactionResponse from "../../../derived-schemas/v12/RemoteStopTransactionResponse.json" with { type: "json" };
import ResetResponse from "../../../derived-schemas/v12/ResetResponse.json" with { type: "json" };
import StartTransactionResponse from "../../../derived-schemas/v12/StartTransactionResponse.json" with { type: "json" };
import StatusNotificationResponse from "../../../derived-schemas/v12/StatusNotificationResponse.json" with { type: "json" };
import StopTransactionResponse from "../../../derived-schemas/v12/StopTransactionResponse.json" with { type: "json" };
import UnlockConnectorResponse from "../../../derived-schemas/v12/UnlockConnectorResponse.json" with { type: "json" };
import UpdateFirmwareResponse from "../../../derived-schemas/v12/UpdateFirmwareResponse.json" with { type: "json" };

/*!
 * JSON schemas derived from the OCPP 1.2 WSDLs, copyright Logica 2010, by the Open OCPP Stack project. They are not Open Charge Alliance schemas.
 * Attribution and terms: derived-schemas/NOTICE.md and provenance/NOTICE.md of the npm package @open-ocpp-stack/ocpp-ts.
 */
export const schemas: VersionSchemas<"1.2"> = {
  version: "1.2",
  request: {
    Authorize: AuthorizeRequest,
    BootNotification: BootNotificationRequest,
    ChangeAvailability: ChangeAvailabilityRequest,
    ChangeConfiguration: ChangeConfigurationRequest,
    ClearCache: ClearCacheRequest,
    DiagnosticsStatusNotification: DiagnosticsStatusNotificationRequest,
    FirmwareStatusNotification: FirmwareStatusNotificationRequest,
    GetDiagnostics: GetDiagnosticsRequest,
    Heartbeat: HeartbeatRequest,
    MeterValues: MeterValuesRequest,
    RemoteStartTransaction: RemoteStartTransactionRequest,
    RemoteStopTransaction: RemoteStopTransactionRequest,
    Reset: ResetRequest,
    StartTransaction: StartTransactionRequest,
    StatusNotification: StatusNotificationRequest,
    StopTransaction: StopTransactionRequest,
    UnlockConnector: UnlockConnectorRequest,
    UpdateFirmware: UpdateFirmwareRequest,
  },
  response: {
    Authorize: AuthorizeResponse,
    BootNotification: BootNotificationResponse,
    ChangeAvailability: ChangeAvailabilityResponse,
    ChangeConfiguration: ChangeConfigurationResponse,
    ClearCache: ClearCacheResponse,
    DiagnosticsStatusNotification: DiagnosticsStatusNotificationResponse,
    FirmwareStatusNotification: FirmwareStatusNotificationResponse,
    GetDiagnostics: GetDiagnosticsResponse,
    Heartbeat: HeartbeatResponse,
    MeterValues: MeterValuesResponse,
    RemoteStartTransaction: RemoteStartTransactionResponse,
    RemoteStopTransaction: RemoteStopTransactionResponse,
    Reset: ResetResponse,
    StartTransaction: StartTransactionResponse,
    StatusNotification: StatusNotificationResponse,
    StopTransaction: StopTransactionResponse,
    UnlockConnector: UnlockConnectorResponse,
    UpdateFirmware: UpdateFirmwareResponse,
  },
  send: {},
  divergences: [
    {
      id: "1.2-authorize-request-id-tag",
      action: "Authorize",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.2" },
      schema: { properties: { idTag: { maxLength: 15 } } },
    },
    {
      id: "1.2-authorize-response-id-tag-info-parent-id-tag",
      action: "Authorize",
      kind: "response",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "7.10" },
      schema: { properties: { idTagInfo: { properties: { parentIdTag: { maxLength: 15 } } } } },
    },
    {
      id: "1.2-boot-notification-request-charge-box-serial-number",
      action: "BootNotification",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.4" },
      schema: { properties: { chargeBoxSerialNumber: { maxLength: 25 } } },
    },
    {
      id: "1.2-boot-notification-request-charge-point-model",
      action: "BootNotification",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.4" },
      schema: { properties: { chargePointModel: { maxLength: 20 } } },
    },
    {
      id: "1.2-boot-notification-request-charge-point-serial-number",
      action: "BootNotification",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.4" },
      schema: { properties: { chargePointSerialNumber: { maxLength: 25 } } },
    },
    {
      id: "1.2-boot-notification-request-charge-point-vendor",
      action: "BootNotification",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.4" },
      schema: { properties: { chargePointVendor: { maxLength: 20 } } },
    },
    {
      id: "1.2-boot-notification-request-firmware-version",
      action: "BootNotification",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.4" },
      schema: { properties: { firmwareVersion: { maxLength: 20 } } },
    },
    {
      id: "1.2-boot-notification-request-iccid",
      action: "BootNotification",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.4" },
      schema: { properties: { iccid: { maxLength: 20 } } },
    },
    {
      id: "1.2-boot-notification-request-imsi",
      action: "BootNotification",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.4" },
      schema: { properties: { imsi: { maxLength: 20 } } },
    },
    {
      id: "1.2-boot-notification-request-meter-serial-number",
      action: "BootNotification",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.4" },
      schema: { properties: { meterSerialNumber: { maxLength: 25 } } },
    },
    {
      id: "1.2-boot-notification-request-meter-type",
      action: "BootNotification",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.4" },
      schema: { properties: { meterType: { maxLength: 25 } } },
    },
    {
      id: "1.2-change-availability-request-connector-id",
      action: "ChangeAvailability",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.6" },
      schema: { properties: { connectorId: { minimum: 0 } } },
    },
    {
      id: "1.2-change-configuration-request-key",
      action: "ChangeConfiguration",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.8" },
      schema: { properties: { key: { maxLength: 50 } } },
    },
    {
      id: "1.2-change-configuration-request-value",
      action: "ChangeConfiguration",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.8" },
      schema: { properties: { value: { maxLength: 500 } } },
    },
    {
      id: "1.2-get-diagnostics-response-file-name",
      action: "GetDiagnostics",
      kind: "response",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.15" },
      schema: { properties: { fileName: { maxLength: 255 } } },
    },
    {
      id: "1.2-meter-values-request-connector-id",
      action: "MeterValues",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.20" },
      schema: { properties: { connectorId: { minimum: 0 } } },
    },
    {
      id: "1.2-remote-start-transaction-connector-id",
      action: "RemoteStartTransaction",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.22" },
      schema: { properties: { idTag: {} }, additionalProperties: false },
    },
    {
      id: "1.2-remote-start-transaction-request-connector-id",
      action: "RemoteStartTransaction",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.22" },
      schema: { properties: { connectorId: { minimum: 1 } } },
    },
    {
      id: "1.2-remote-start-transaction-request-id-tag",
      action: "RemoteStartTransaction",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.22" },
      schema: { properties: { idTag: { maxLength: 15 } } },
    },
    {
      id: "1.2-start-transaction-request-connector-id",
      action: "StartTransaction",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.28" },
      schema: { properties: { connectorId: { minimum: 1 } } },
    },
    {
      id: "1.2-start-transaction-request-id-tag",
      action: "StartTransaction",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.28" },
      schema: { properties: { idTag: { maxLength: 15 } } },
    },
    {
      id: "1.2-start-transaction-response-id-tag-info-parent-id-tag",
      action: "StartTransaction",
      kind: "response",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "7.10" },
      schema: { properties: { idTagInfo: { properties: { parentIdTag: { maxLength: 15 } } } } },
    },
    {
      id: "1.2-status-notification-request-connector-id",
      action: "StatusNotification",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.30" },
      schema: { properties: { connectorId: { minimum: 0 } } },
    },
    {
      id: "1.2-stop-transaction-response-id-tag-info-parent-id-tag",
      action: "StopTransaction",
      kind: "response",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "7.10" },
      schema: { properties: { idTagInfo: { properties: { parentIdTag: { maxLength: 15 } } } } },
    },
    {
      id: "1.2-unlock-connector-request-connector-id",
      action: "UnlockConnector",
      kind: "request",
      source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.34" },
      schema: { properties: { connectorId: { minimum: 1 } } },
    },
  ],
};
