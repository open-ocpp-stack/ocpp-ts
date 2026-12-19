// This file is generated, do not edit.
// Regenerate with: node scripts/generate-soap-model.mjs --write
// formatVersion: 1
// From packages/soap/src/generated/v16.ts and the 1.6 JSON schemas: types only, no SOAP or XML code.

import type * as json from "./v16.js";

/** A list of `minOccurs` 1 and `maxOccurs` unbounded. */
type NonEmpty<T> = readonly [T, ...T[]];

/** The OCPP-J type that GetCompositeScheduleResponseChargingSchedule overrides. */
type JsonGetCompositeScheduleResponseChargingSchedule = NonNullable<
  json.CallResponses["GetCompositeSchedule"]["chargingSchedule"]
>;

/** GetCompositeSchedule.response/chargingSchedule as OCPP-S 1.6 has it. */
export type GetCompositeScheduleResponseChargingSchedule = Omit<
  JsonGetCompositeScheduleResponseChargingSchedule,
  "chargingSchedulePeriod"
> & {
  readonly chargingSchedulePeriod: NonEmpty<
    NonNullable<JsonGetCompositeScheduleResponseChargingSchedule["chargingSchedulePeriod"]>[number]
  >;
};

/** GetCompositeSchedule.response as OCPP-S 1.6 has it. */
export type GetCompositeScheduleResponse = Omit<
  json.CallResponses["GetCompositeSchedule"],
  "chargingSchedule"
> & { readonly chargingSchedule?: GetCompositeScheduleResponseChargingSchedule };

/** The OCPP-J type that MeterValuesRequestMeterValue overrides. */
type JsonMeterValuesRequestMeterValue = NonNullable<
  json.CallRequests["MeterValues"]["meterValue"]
>[number];

/** The OCPP-J type that MeterValuesRequestMeterValueSampledValue overrides. */
type JsonMeterValuesRequestMeterValueSampledValue = NonNullable<
  JsonMeterValuesRequestMeterValue["sampledValue"]
>[number];

/** MeterValues.request/meterValue/sampledValue as OCPP-S 1.6 has it. */
export type MeterValuesRequestMeterValueSampledValue = Omit<
  JsonMeterValuesRequestMeterValueSampledValue,
  "unit"
> & {
  readonly unit?: Exclude<
    NonNullable<JsonMeterValuesRequestMeterValueSampledValue["unit"]>,
    "Celcius"
  >;
};

/** MeterValues.request/meterValue as OCPP-S 1.6 has it. */
export type MeterValuesRequestMeterValue = Omit<
  JsonMeterValuesRequestMeterValue,
  "sampledValue"
> & { readonly sampledValue: NonEmpty<MeterValuesRequestMeterValueSampledValue> };

/** MeterValues.request as OCPP-S 1.6 has it. */
export type MeterValuesRequest = Omit<json.CallRequests["MeterValues"], "meterValue"> & {
  readonly meterValue?: readonly MeterValuesRequestMeterValue[];
};

/** The OCPP-J type that RemoteStartTransactionRequestChargingProfile overrides. */
type JsonRemoteStartTransactionRequestChargingProfile = NonNullable<
  json.CallRequests["RemoteStartTransaction"]["chargingProfile"]
>;

/** The OCPP-J type that RemoteStartTransactionRequestChargingProfileChargingSchedule overrides. */
type JsonRemoteStartTransactionRequestChargingProfileChargingSchedule = NonNullable<
  JsonRemoteStartTransactionRequestChargingProfile["chargingSchedule"]
>;

/** RemoteStartTransaction.request/chargingProfile/chargingSchedule as OCPP-S 1.6 has it. */
export type RemoteStartTransactionRequestChargingProfileChargingSchedule = Omit<
  JsonRemoteStartTransactionRequestChargingProfileChargingSchedule,
  "chargingSchedulePeriod"
> & {
  readonly chargingSchedulePeriod: NonEmpty<
    NonNullable<
      JsonRemoteStartTransactionRequestChargingProfileChargingSchedule["chargingSchedulePeriod"]
    >[number]
  >;
};

/** RemoteStartTransaction.request/chargingProfile as OCPP-S 1.6 has it. */
export type RemoteStartTransactionRequestChargingProfile = Omit<
  JsonRemoteStartTransactionRequestChargingProfile,
  "chargingSchedule"
> & { readonly chargingSchedule: RemoteStartTransactionRequestChargingProfileChargingSchedule };

/** RemoteStartTransaction.request as OCPP-S 1.6 has it. */
export type RemoteStartTransactionRequest = Omit<
  json.CallRequests["RemoteStartTransaction"],
  "chargingProfile"
> & { readonly chargingProfile?: RemoteStartTransactionRequestChargingProfile };

/** The OCPP-J type that SetChargingProfileRequestCsChargingProfiles overrides. */
type JsonSetChargingProfileRequestCsChargingProfiles = NonNullable<
  json.CallRequests["SetChargingProfile"]["csChargingProfiles"]
>;

/** The OCPP-J type that SetChargingProfileRequestCsChargingProfilesChargingSchedule overrides. */
type JsonSetChargingProfileRequestCsChargingProfilesChargingSchedule = NonNullable<
  JsonSetChargingProfileRequestCsChargingProfiles["chargingSchedule"]
>;

/** SetChargingProfile.request/csChargingProfiles/chargingSchedule as OCPP-S 1.6 has it. */
export type SetChargingProfileRequestCsChargingProfilesChargingSchedule = Omit<
  JsonSetChargingProfileRequestCsChargingProfilesChargingSchedule,
  "chargingSchedulePeriod"
> & {
  readonly chargingSchedulePeriod: NonEmpty<
    NonNullable<
      JsonSetChargingProfileRequestCsChargingProfilesChargingSchedule["chargingSchedulePeriod"]
    >[number]
  >;
};

/** SetChargingProfile.request/csChargingProfiles as OCPP-S 1.6 has it. */
export type SetChargingProfileRequestCsChargingProfiles = Omit<
  JsonSetChargingProfileRequestCsChargingProfiles,
  "chargingSchedule"
> & { readonly chargingSchedule: SetChargingProfileRequestCsChargingProfilesChargingSchedule };

/** SetChargingProfile.request as OCPP-S 1.6 has it. */
export type SetChargingProfileRequest = Omit<
  json.CallRequests["SetChargingProfile"],
  "csChargingProfiles"
> & { readonly csChargingProfiles: SetChargingProfileRequestCsChargingProfiles };

/** The OCPP-J type that StopTransactionRequestTransactionData overrides. */
type JsonStopTransactionRequestTransactionData = NonNullable<
  json.CallRequests["StopTransaction"]["transactionData"]
>[number];

/** The OCPP-J type that StopTransactionRequestTransactionDataSampledValue overrides. */
type JsonStopTransactionRequestTransactionDataSampledValue = NonNullable<
  JsonStopTransactionRequestTransactionData["sampledValue"]
>[number];

/** StopTransaction.request/transactionData/sampledValue as OCPP-S 1.6 has it. */
export type StopTransactionRequestTransactionDataSampledValue = Omit<
  JsonStopTransactionRequestTransactionDataSampledValue,
  "unit"
> & {
  readonly unit?: Exclude<
    NonNullable<JsonStopTransactionRequestTransactionDataSampledValue["unit"]>,
    "Celcius"
  >;
};

/** StopTransaction.request/transactionData as OCPP-S 1.6 has it. */
export type StopTransactionRequestTransactionData = Omit<
  JsonStopTransactionRequestTransactionData,
  "sampledValue"
> & { readonly sampledValue: NonEmpty<StopTransactionRequestTransactionDataSampledValue> };

/** StopTransaction.request as OCPP-S 1.6 has it. */
export type StopTransactionRequest = Omit<
  json.CallRequests["StopTransaction"],
  "transactionData"
> & { readonly transactionData?: readonly StopTransactionRequestTransactionData[] };

/** The request of each CALL of OCPP-S 1.6, by action. */
export interface CallRequests {
  readonly Authorize: json.CallRequests["Authorize"];
  readonly BootNotification: json.CallRequests["BootNotification"];
  readonly CancelReservation: json.CallRequests["CancelReservation"];
  readonly ChangeAvailability: json.CallRequests["ChangeAvailability"];
  readonly ChangeConfiguration: json.CallRequests["ChangeConfiguration"];
  readonly ClearCache: json.CallRequests["ClearCache"];
  readonly ClearChargingProfile: json.CallRequests["ClearChargingProfile"];
  readonly DataTransfer: json.CallRequests["DataTransfer"];
  readonly DiagnosticsStatusNotification: json.CallRequests["DiagnosticsStatusNotification"];
  readonly FirmwareStatusNotification: json.CallRequests["FirmwareStatusNotification"];
  readonly GetCompositeSchedule: json.CallRequests["GetCompositeSchedule"];
  readonly GetConfiguration: json.CallRequests["GetConfiguration"];
  readonly GetDiagnostics: json.CallRequests["GetDiagnostics"];
  readonly GetLocalListVersion: json.CallRequests["GetLocalListVersion"];
  readonly Heartbeat: json.CallRequests["Heartbeat"];
  readonly MeterValues: MeterValuesRequest;
  readonly RemoteStartTransaction: RemoteStartTransactionRequest;
  readonly RemoteStopTransaction: json.CallRequests["RemoteStopTransaction"];
  readonly ReserveNow: json.CallRequests["ReserveNow"];
  readonly Reset: json.CallRequests["Reset"];
  readonly SendLocalList: json.CallRequests["SendLocalList"];
  readonly SetChargingProfile: SetChargingProfileRequest;
  readonly StartTransaction: json.CallRequests["StartTransaction"];
  readonly StatusNotification: json.CallRequests["StatusNotification"];
  readonly StopTransaction: StopTransactionRequest;
  readonly TriggerMessage: json.CallRequests["TriggerMessage"];
  readonly UnlockConnector: json.CallRequests["UnlockConnector"];
  readonly UpdateFirmware: json.CallRequests["UpdateFirmware"];
}

/** The response of each CALL of OCPP-S 1.6, by action. */
export interface CallResponses {
  readonly Authorize: json.CallResponses["Authorize"];
  readonly BootNotification: json.CallResponses["BootNotification"];
  readonly CancelReservation: json.CallResponses["CancelReservation"];
  readonly ChangeAvailability: json.CallResponses["ChangeAvailability"];
  readonly ChangeConfiguration: json.CallResponses["ChangeConfiguration"];
  readonly ClearCache: json.CallResponses["ClearCache"];
  readonly ClearChargingProfile: json.CallResponses["ClearChargingProfile"];
  readonly DataTransfer: json.CallResponses["DataTransfer"];
  readonly DiagnosticsStatusNotification: json.CallResponses["DiagnosticsStatusNotification"];
  readonly FirmwareStatusNotification: json.CallResponses["FirmwareStatusNotification"];
  readonly GetCompositeSchedule: GetCompositeScheduleResponse;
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
  readonly SetChargingProfile: json.CallResponses["SetChargingProfile"];
  readonly StartTransaction: json.CallResponses["StartTransaction"];
  readonly StatusNotification: json.CallResponses["StatusNotification"];
  readonly StopTransaction: json.CallResponses["StopTransaction"];
  readonly TriggerMessage: json.CallResponses["TriggerMessage"];
  readonly UnlockConnector: json.CallResponses["UnlockConnector"];
  readonly UpdateFirmware: json.CallResponses["UpdateFirmware"];
}
