// This file is generated, do not edit.
// Regenerate with: node scripts/generate-soap-model.mjs --write
// formatVersion: 1
// From packages/soap/src/generated/v15.ts and the 1.5 JSON schemas: types only, no SOAP or XML code.

import type * as json from "./v15.js";

/** A list of `minOccurs` 1 and `maxOccurs` unbounded. */
type NonEmpty<T> = readonly [T, ...T[]];

/** The OCPP-J type that MeterValuesRequestValues overrides. */
type JsonMeterValuesRequestValues = NonNullable<json.CallRequests["MeterValues"]["values"]>[number];

/** MeterValues.request/values as OCPP-S 1.5 has it. */
export type MeterValuesRequestValues = Omit<JsonMeterValuesRequestValues, "value"> & {
  readonly value: NonEmpty<NonNullable<JsonMeterValuesRequestValues["value"]>[number]>;
};

/** MeterValues.request as OCPP-S 1.5 has it. */
export type MeterValuesRequest = Omit<json.CallRequests["MeterValues"], "values"> & {
  readonly values?: readonly MeterValuesRequestValues[];
};

/** The OCPP-J type that StopTransactionRequestTransactionData overrides. */
type JsonStopTransactionRequestTransactionData = NonNullable<
  json.CallRequests["StopTransaction"]["transactionData"]
>[number];

/** The OCPP-J type that StopTransactionRequestTransactionDataValues overrides. */
type JsonStopTransactionRequestTransactionDataValues = NonNullable<
  JsonStopTransactionRequestTransactionData["values"]
>[number];

/** StopTransaction.request/transactionData/values as OCPP-S 1.5 has it. */
export type StopTransactionRequestTransactionDataValues = Omit<
  JsonStopTransactionRequestTransactionDataValues,
  "value"
> & {
  readonly value: NonEmpty<
    NonNullable<JsonStopTransactionRequestTransactionDataValues["value"]>[number]
  >;
};

/** StopTransaction.request/transactionData as OCPP-S 1.5 has it. */
export type StopTransactionRequestTransactionData = Omit<
  JsonStopTransactionRequestTransactionData,
  "values"
> & { readonly values?: readonly StopTransactionRequestTransactionDataValues[] };

/** StopTransaction.request as OCPP-S 1.5 has it. */
export type StopTransactionRequest = Omit<
  json.CallRequests["StopTransaction"],
  "transactionData"
> & { readonly transactionData?: readonly StopTransactionRequestTransactionData[] };

/** The request of each CALL of OCPP-S 1.5, by action. */
export interface CallRequests {
  readonly Authorize: json.CallRequests["Authorize"];
  readonly BootNotification: json.CallRequests["BootNotification"];
  readonly CancelReservation: json.CallRequests["CancelReservation"];
  readonly ChangeAvailability: json.CallRequests["ChangeAvailability"];
  readonly ChangeConfiguration: json.CallRequests["ChangeConfiguration"];
  readonly ClearCache: json.CallRequests["ClearCache"];
  readonly DataTransfer: json.CallRequests["DataTransfer"];
  readonly DiagnosticsStatusNotification: json.CallRequests["DiagnosticsStatusNotification"];
  readonly FirmwareStatusNotification: json.CallRequests["FirmwareStatusNotification"];
  readonly GetConfiguration: json.CallRequests["GetConfiguration"];
  readonly GetDiagnostics: json.CallRequests["GetDiagnostics"];
  readonly GetLocalListVersion: json.CallRequests["GetLocalListVersion"];
  readonly Heartbeat: json.CallRequests["Heartbeat"];
  readonly MeterValues: MeterValuesRequest;
  readonly RemoteStartTransaction: json.CallRequests["RemoteStartTransaction"];
  readonly RemoteStopTransaction: json.CallRequests["RemoteStopTransaction"];
  readonly ReserveNow: json.CallRequests["ReserveNow"];
  readonly Reset: json.CallRequests["Reset"];
  readonly SendLocalList: json.CallRequests["SendLocalList"];
  readonly StartTransaction: json.CallRequests["StartTransaction"];
  readonly StatusNotification: json.CallRequests["StatusNotification"];
  readonly StopTransaction: StopTransactionRequest;
  readonly UnlockConnector: json.CallRequests["UnlockConnector"];
  readonly UpdateFirmware: json.CallRequests["UpdateFirmware"];
}

/** The response of each CALL of OCPP-S 1.5, by action. */
export interface CallResponses {
  readonly Authorize: json.CallResponses["Authorize"];
  readonly BootNotification: json.CallResponses["BootNotification"];
  readonly CancelReservation: json.CallResponses["CancelReservation"];
  readonly ChangeAvailability: json.CallResponses["ChangeAvailability"];
  readonly ChangeConfiguration: json.CallResponses["ChangeConfiguration"];
  readonly ClearCache: json.CallResponses["ClearCache"];
  readonly DataTransfer: json.CallResponses["DataTransfer"];
  readonly DiagnosticsStatusNotification: json.CallResponses["DiagnosticsStatusNotification"];
  readonly FirmwareStatusNotification: json.CallResponses["FirmwareStatusNotification"];
  readonly GetConfiguration: json.CallResponses["GetConfiguration"];
  readonly GetDiagnostics: json.CallResponses["GetDiagnostics"];
  readonly GetLocalListVersion: json.CallResponses["GetLocalListVersion"];
  readonly Heartbeat: json.CallResponses["Heartbeat"];
  readonly MeterValues: json.CallResponses["MeterValues"];
  readonly RemoteStartTransaction: json.CallResponses["RemoteStartTransaction"];
  readonly RemoteStopTransaction: json.CallResponses["RemoteStopTransaction"];
  readonly ReserveNow: json.CallResponses["ReserveNow"];
  readonly Reset: json.CallResponses["Reset"];
  readonly SendLocalList: json.CallResponses["SendLocalList"];
  readonly StartTransaction: json.CallResponses["StartTransaction"];
  readonly StatusNotification: json.CallResponses["StatusNotification"];
  readonly StopTransaction: json.CallResponses["StopTransaction"];
  readonly UnlockConnector: json.CallResponses["UnlockConnector"];
  readonly UpdateFirmware: json.CallResponses["UpdateFirmware"];
}
