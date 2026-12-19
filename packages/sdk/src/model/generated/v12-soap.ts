// This file is generated, do not edit.
// Regenerate with: node scripts/generate-soap-model.mjs --write
// formatVersion: 1
// From packages/soap/src/generated/v12.ts and the 1.2 JSON schemas: types only, no SOAP or XML code.

import type * as json from "./v12.js";

/** RemoteStartTransaction.request as OCPP-S 1.2 has it. */
export type RemoteStartTransactionRequest = Omit<
  json.CallRequests["RemoteStartTransaction"],
  "connectorId"
>;

/** The request of each CALL of OCPP-S 1.2, by action. */
export interface CallRequests {
  readonly Authorize: json.CallRequests["Authorize"];
  readonly BootNotification: json.CallRequests["BootNotification"];
  readonly ChangeAvailability: json.CallRequests["ChangeAvailability"];
  readonly ChangeConfiguration: json.CallRequests["ChangeConfiguration"];
  readonly ClearCache: json.CallRequests["ClearCache"];
  readonly DiagnosticsStatusNotification: json.CallRequests["DiagnosticsStatusNotification"];
  readonly FirmwareStatusNotification: json.CallRequests["FirmwareStatusNotification"];
  readonly GetDiagnostics: json.CallRequests["GetDiagnostics"];
  readonly Heartbeat: json.CallRequests["Heartbeat"];
  readonly MeterValues: json.CallRequests["MeterValues"];
  readonly RemoteStartTransaction: RemoteStartTransactionRequest;
  readonly RemoteStopTransaction: json.CallRequests["RemoteStopTransaction"];
  readonly Reset: json.CallRequests["Reset"];
  readonly StartTransaction: json.CallRequests["StartTransaction"];
  readonly StatusNotification: json.CallRequests["StatusNotification"];
  readonly StopTransaction: json.CallRequests["StopTransaction"];
  readonly UnlockConnector: json.CallRequests["UnlockConnector"];
  readonly UpdateFirmware: json.CallRequests["UpdateFirmware"];
}

/** The response of each CALL of OCPP-S 1.2, by action. */
export interface CallResponses {
  readonly Authorize: json.CallResponses["Authorize"];
  readonly BootNotification: json.CallResponses["BootNotification"];
  readonly ChangeAvailability: json.CallResponses["ChangeAvailability"];
  readonly ChangeConfiguration: json.CallResponses["ChangeConfiguration"];
  readonly ClearCache: json.CallResponses["ClearCache"];
  readonly DiagnosticsStatusNotification: json.CallResponses["DiagnosticsStatusNotification"];
  readonly FirmwareStatusNotification: json.CallResponses["FirmwareStatusNotification"];
  readonly GetDiagnostics: json.CallResponses["GetDiagnostics"];
  readonly Heartbeat: json.CallResponses["Heartbeat"];
  readonly MeterValues: json.CallResponses["MeterValues"];
  readonly RemoteStartTransaction: json.CallResponses["RemoteStartTransaction"];
  readonly RemoteStopTransaction: json.CallResponses["RemoteStopTransaction"];
  readonly Reset: json.CallResponses["Reset"];
  readonly StartTransaction: json.CallResponses["StartTransaction"];
  readonly StatusNotification: json.CallResponses["StatusNotification"];
  readonly StopTransaction: json.CallResponses["StopTransaction"];
  readonly UnlockConnector: json.CallResponses["UnlockConnector"];
  readonly UpdateFirmware: json.CallResponses["UpdateFirmware"];
}
