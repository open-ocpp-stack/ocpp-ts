import type {
  ActionName,
  ActionRole,
  Binding,
  BindingFor,
  CallAction,
  InitiatorOf,
  RequestOf,
  ResponseOf,
  SendAction,
  Version,
  actionCatalog,
} from "../src/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type Has<U, Member> = [Member] extends [U] ? true : false;

export type VersionKeys = Expect<Equal<keyof typeof actionCatalog, Version>>;
export type RoleUnion = Expect<Equal<ActionRole, "station" | "csms" | "local-controller">>;

// @ts-expect-error OCPP 2.0 is not a supported version
export type UnsupportedVersion20 = ActionName<"2.0">;
// @ts-expect-error OCPP 2.2 is not a supported version
export type UnsupportedVersion22 = CallAction<"2.2", "station">;

export type CostUpdatedIn201 = Expect<Has<ActionName<"2.0.1">, "CostUpdated">>;
export type CostUpdatedIn21 = Expect<Has<ActionName<"2.1">, "CostUpdated">>;
export type CostUpdatedNotIn16 = Expect<Equal<Has<ActionName<"1.6">, "CostUpdated">, false>>;
export type RemoteStartIn16 = Expect<Has<ActionName<"1.6">, "RemoteStartTransaction">>;
export type RemoteStartNotIn21 = Expect<
  Equal<Has<ActionName<"2.1">, "RemoteStartTransaction">, false>
>;
export type StreamIn21 = Expect<Has<ActionName<"2.1">, "NotifyPeriodicEventStream">>;
export type StreamNotIn201 = Expect<
  Equal<Has<ActionName<"2.0.1">, "NotifyPeriodicEventStream">, false>
>;

export type UnionOfVersions = Expect<
  Has<ActionName<"1.6" | "2.1">, "RemoteStartTransaction" | "NotifyPeriodicEventStream">
>;

type EachVersion<Check extends Record<Version, boolean>> = Check[Version];
export type BootByStation = Expect<
  EachVersion<{
    "1.2": Has<CallAction<"1.2", "station">, "BootNotification">;
    "1.5": Has<CallAction<"1.5", "station">, "BootNotification">;
    "1.6": Has<CallAction<"1.6", "station">, "BootNotification">;
    "2.0.1": Has<CallAction<"2.0.1", "station">, "BootNotification">;
    "2.1": Has<CallAction<"2.1", "station">, "BootNotification">;
  }>
>;
export type BootNotByCsms = Expect<
  Equal<
    | Has<CallAction<"1.2", "csms">, "BootNotification">
    | Has<CallAction<"1.5", "csms">, "BootNotification">
    | Has<CallAction<"1.6", "csms">, "BootNotification">
    | Has<CallAction<"2.0.1", "csms">, "BootNotification">
    | Has<CallAction<"2.1", "csms">, "BootNotification">,
    false
  >
>;
export type ResetByCsms = Expect<
  EachVersion<{
    "1.2": Has<CallAction<"1.2", "csms">, "Reset">;
    "1.5": Has<CallAction<"1.5", "csms">, "Reset">;
    "1.6": Has<CallAction<"1.6", "csms">, "Reset">;
    "2.0.1": Has<CallAction<"2.0.1", "csms">, "Reset">;
    "2.1": Has<CallAction<"2.1", "csms">, "Reset">;
  }>
>;
export type ResetNotByStation = Expect<
  Equal<
    | Has<CallAction<"1.2", "station">, "Reset">
    | Has<CallAction<"1.5", "station">, "Reset">
    | Has<CallAction<"1.6", "station">, "Reset">
    | Has<CallAction<"2.0.1", "station">, "Reset">
    | Has<CallAction<"2.1", "station">, "Reset">,
    false
  >
>;
export type DataTransferByStation16 = Expect<Has<CallAction<"1.6", "station">, "DataTransfer">>;
export type DataTransferByCsms16 = Expect<Has<CallAction<"1.6", "csms">, "DataTransfer">>;
export type PublishStatusByLocalController21 = Expect<
  Has<CallAction<"2.1", "local-controller">, "PublishFirmwareStatusNotification">
>;
export type PublishStatusNotByStation21 = Expect<
  Equal<Has<CallAction<"2.1", "station">, "PublishFirmwareStatusNotification">, false>
>;
export type PublishStatusByLocalController201 = Expect<
  Has<CallAction<"2.0.1", "local-controller">, "PublishFirmwareStatusNotification">
>;
export type PublishStatusNotByStation201 = Expect<
  Equal<Has<CallAction<"2.0.1", "station">, "PublishFirmwareStatusNotification">, false>
>;
export type NoLocalControllerIn16 = Expect<Equal<CallAction<"1.6", "local-controller">, never>>;
// @ts-expect-error "charger" is not an action role
export type UnknownRole = CallAction<"2.1", "charger">;

export type StreamIsSend21 = Expect<Equal<SendAction<"2.1">, "NotifyPeriodicEventStream">>;
export type StreamIsStationSend21 = Expect<
  Has<SendAction<"2.1", "station">, "NotifyPeriodicEventStream">
>;
export type StreamIsNotCall21 = Expect<
  Equal<Has<CallAction<"2.1", ActionRole>, "NotifyPeriodicEventStream">, false>
>;
export type StreamIsNotCsmsSend21 = Expect<
  Equal<Has<SendAction<"2.1", "csms">, "NotifyPeriodicEventStream">, false>
>;
export type BootIsNotSend21 = Expect<Equal<Has<SendAction<"2.1">, "BootNotification">, false>>;
export type NoLocalControllerSend21 = Expect<Equal<SendAction<"2.1", "local-controller">, never>>;
export type NoSendIn201 = Expect<Equal<SendAction<"2.0.1">, never>>;
export type NoSendIn16 = Expect<Equal<SendAction<"1.6">, never>>;

export type StreamInitiator21 = Expect<
  Equal<InitiatorOf<"2.1", "NotifyPeriodicEventStream">, "station">
>;
export type DataTransferInitiators16 = Expect<
  Equal<InitiatorOf<"1.6", "DataTransfer">, "station" | "csms">
>;
export type RemoteStartInitiatorAcrossVersions = Expect<
  Equal<InitiatorOf<"1.6" | "2.1", "RemoteStartTransaction">, "csms">
>;
export type BootInitiator201 = Expect<Equal<InitiatorOf<"2.0.1", "BootNotification">, "station">>;
// @ts-expect-error NotifyPeriodicEventStream does not exist in OCPP 2.0.1
export type StreamInitiator201 = InitiatorOf<"2.0.1", "NotifyPeriodicEventStream">;

// OCPP 1.6 Security Whitepaper Edition 4 actions join the 1.6 JSON catalog
// with the direction of their sender.
export type SignCertificateByStation16 = Expect<
  Has<CallAction<"1.6", "station">, "SignCertificate">
>;
export type SecurityEventByStation16 = Expect<
  Has<CallAction<"1.6", "station">, "SecurityEventNotification">
>;
export type GetLogByCsms16 = Expect<Has<CallAction<"1.6", "csms">, "GetLog">>;
export type InstallCertificateByCsms16 = Expect<
  Has<CallAction<"1.6", "csms">, "InstallCertificate">
>;
export type WhitepaperNotIn201 = Expect<
  Equal<Has<ActionName<"2.0.1">, "SignedUpdateFirmware">, false>
>;
export type GetLogRequest16 = Expect<
  Equal<
    RequestOf<"1.6", "GetLog">,
    {
      readonly log: {
        readonly remoteLocation: string;
        readonly oldestTimestamp?: string;
        readonly latestTimestamp?: string;
      };
      readonly logType: "DiagnosticsLog" | "SecurityLog";
      readonly requestId: number;
      readonly retries?: number;
      readonly retryInterval?: number;
    }
  >
>;
export type GetLogResponseStatus16 = Expect<
  Equal<ResponseOf<"1.6", "GetLog">["status"], "Accepted" | "Rejected" | "AcceptedCanceled">
>;
type StationCall16<A extends CallAction<"1.6", "station">> = A;
type CsmsCall16<A extends CallAction<"1.6", "csms">> = A;
// @ts-expect-error GetLog is sent by the Central System, not the Charge Point
export type GetLogFromStation16 = StationCall16<"GetLog">;
// @ts-expect-error SignCertificate is sent by the Charge Point, not the Central System
export type SignCertificateFromCsms16 = CsmsCall16<"SignCertificate">;

// OCPP 1.2 and 1.5: the operations of the official WSDLs, by initiator.
type Station12 =
  | "Authorize"
  | "BootNotification"
  | "DiagnosticsStatusNotification"
  | "FirmwareStatusNotification"
  | "Heartbeat"
  | "MeterValues"
  | "StartTransaction"
  | "StatusNotification"
  | "StopTransaction";
type Csms12 =
  | "ChangeAvailability"
  | "ChangeConfiguration"
  | "ClearCache"
  | "GetDiagnostics"
  | "RemoteStartTransaction"
  | "RemoteStopTransaction"
  | "Reset"
  | "UnlockConnector"
  | "UpdateFirmware";
type Station15 = Station12 | "DataTransfer";
type Csms15 =
  | Csms12
  | "CancelReservation"
  | "DataTransfer"
  | "GetConfiguration"
  | "GetLocalListVersion"
  | "ReserveNow"
  | "SendLocalList";
export type LegacyActionMaps = [
  Expect<Equal<CallAction<"1.2", "station">, Station12>>,
  Expect<Equal<CallAction<"1.2", "csms">, Csms12>>,
  Expect<Equal<ActionName<"1.2">, Station12 | Csms12>>,
  Expect<Equal<CallAction<"1.5", "station">, Station15>>,
  Expect<Equal<CallAction<"1.5", "csms">, Csms15>>,
  Expect<Equal<ActionName<"1.5">, Station15 | Csms15>>,
  Expect<Equal<CallAction<"1.2", "local-controller">, never>>,
  Expect<Equal<CallAction<"1.5", "local-controller">, never>>,
  Expect<Equal<SendAction<"1.2">, never>>,
  Expect<Equal<SendAction<"1.5">, never>>,
  Expect<Equal<InitiatorOf<"1.2", "Reset">, "csms">>,
  Expect<Equal<InitiatorOf<"1.2", "BootNotification">, "station">>,
  Expect<Equal<InitiatorOf<"1.5", "ReserveNow">, "csms">>,
  Expect<Equal<InitiatorOf<"1.5", "DataTransfer">, "station" | "csms">>,
];
// @ts-expect-error OCPP 1.2 has no DataTransfer
export type DataTransferInitiator12 = InitiatorOf<"1.2", "DataTransfer">;
// @ts-expect-error TriggerMessage arrives with OCPP 1.6
export type TriggerMessageInitiator15 = InitiatorOf<"1.5", "TriggerMessage">;

// The binding is part of the profile: OCPP 1.6 SOAP has not the 11 actions of the
// Security Whitepaper, which covers 1.6-J only (§1.4, ADR 0007).
type WhitepaperStation16 =
  | "LogStatusNotification"
  | "SecurityEventNotification"
  | "SignCertificate"
  | "SignedFirmwareStatusNotification";
type WhitepaperCsms16 =
  | "CertificateSigned"
  | "DeleteCertificate"
  | "ExtendedTriggerMessage"
  | "GetInstalledCertificateIds"
  | "GetLog"
  | "InstallCertificate"
  | "SignedUpdateFirmware";
type Station16 = Station15;
type Csms16 =
  | Csms15
  | "ClearChargingProfile"
  | "GetCompositeSchedule"
  | "SetChargingProfile"
  | "TriggerMessage";
export type BindingActionMaps = [
  Expect<Equal<CallAction<"1.6", "station", "soap">, Station16>>,
  Expect<Equal<CallAction<"1.6", "csms", "soap">, Csms16>>,
  Expect<Equal<ActionName<"1.6", "soap">, Station16 | Csms16>>,
  Expect<Equal<CallAction<"1.6", "station", "json">, Station16 | WhitepaperStation16>>,
  Expect<Equal<CallAction<"1.6", "csms", "json">, Csms16 | WhitepaperCsms16>>,
  Expect<
    Equal<ActionName<"1.6", "json">, Station16 | Csms16 | WhitepaperStation16 | WhitepaperCsms16>
  >,
  Expect<Equal<CallAction<"1.6", "local-controller", "soap">, never>>,
  Expect<Equal<Extract<CallAction<"1.6", ActionRole, "soap">, WhitepaperStation16>, never>>,
  Expect<Equal<Extract<CallAction<"1.6", ActionRole, "soap">, WhitepaperCsms16>, never>>,
  // 1.2 and 1.5 have the same actions on both bindings.
  Expect<Equal<CallAction<"1.2", "station", "soap">, Station12>>,
  Expect<Equal<CallAction<"1.2", "csms", "soap">, Csms12>>,
  Expect<Equal<ActionName<"1.5", "soap">, Station15 | Csms15>>,
  // JSON is the default.
  Expect<Equal<ActionName<"1.6">, ActionName<"1.6", "json">>>,
  Expect<Equal<CallAction<"1.6", "csms">, CallAction<"1.6", "csms", "json">>>,
  Expect<Equal<ActionName<"2.0.1">, ActionName<"2.0.1", "json">>>,
  Expect<Equal<CallAction<"2.0.1", "station">, CallAction<"2.0.1", "station", "json">>>,
  Expect<Equal<CallAction<"2.0.1", "csms">, CallAction<"2.0.1", "csms", "json">>>,
  Expect<Equal<CallAction<"2.1", "station">, CallAction<"2.1", "station", "json">>>,
  Expect<Equal<CallAction<"2.1", "csms">, CallAction<"2.1", "csms", "json">>>,
  Expect<Equal<SendAction<"2.1">, SendAction<"2.1", ActionRole, "json">>>,
  // SEND never travels over SOAP.
  Expect<Equal<SendAction<"1.2" | "1.5" | "1.6", ActionRole, "soap">, never>>,
  Expect<Equal<SendAction<Version, ActionRole, "soap">, never>>,
  Expect<Equal<SendAction<"2.1", "station", "json">, "NotifyPeriodicEventStream">>,
  Expect<Equal<SendAction<"2.1", "csms", "json">, never>>,
  // Unions distribute: a pair without binding adds no action, a pair with one adds its own.
  Expect<Equal<ActionName<"1.6" | "2.1", "soap">, ActionName<"1.6", "soap">>>,
  Expect<Equal<ActionName<"1.6", Binding>, ActionName<"1.6", "json">>>,
  Expect<Equal<CallAction<"1.6" | "2.0.1", "csms", "soap">, CallAction<"1.6", "csms", "soap">>>,
  // A payload does not depend on the binding: every SOAP action has one.
  Expect<
    Equal<ResponseOf<"1.6", CallAction<"1.6", "csms", "soap">> extends object ? true : false, true>
  >,
];

// The generic form that a session typed by its profile uses.
export function actionsOn<V extends Version, B extends BindingFor<V>>(
  version: V,
  binding: B,
  ...actions: readonly CallAction<V, "csms", B>[]
): void {
  void version;
  void binding;
  void actions;
}
actionsOn("1.6", "soap", "Reset", "TriggerMessage");
actionsOn("1.6", "json", "Reset", "GetLog");
actionsOn("2.0.1", "json", "Reset", "GetLog");
actionsOn("2.1", "json", "Reset", "GetLog");
// @ts-expect-error GetLog is a JSON-only action of OCPP 1.6
actionsOn("1.6", "soap", "GetLog");
// @ts-expect-error OCPP 2.0.1 has no SOAP binding
actionsOn("2.0.1", "soap");
// @ts-expect-error OCPP 2.1 has no SOAP binding
actionsOn("2.1", "soap");

// @ts-expect-error OCPP 2.0.1 has no SOAP binding
export type ActionName201Soap = ActionName<"2.0.1", "soap">;
// @ts-expect-error OCPP 2.1 has no SOAP binding
export type ActionName21Soap = ActionName<"2.1", "soap">;
// @ts-expect-error OCPP 2.0.1 has no SOAP binding
export type StationCall201Soap = CallAction<"2.0.1", "station", "soap">;
// @ts-expect-error OCPP 2.1 has no SOAP binding
export type CsmsCall21Soap = CallAction<"2.1", "csms", "soap">;
// @ts-expect-error OCPP 2.1 has no SOAP binding
export type Send21Soap = SendAction<"2.1", "station", "soap">;
// @ts-expect-error the binding is json or soap
export type UnknownBinding = ActionName<"1.6", "xml">;

type StationSoapCall16<A extends CallAction<"1.6", "station", "soap">> = A;
type CsmsSoapCall16<A extends CallAction<"1.6", "csms", "soap">> = A;
export type BootFromStation16Soap = StationSoapCall16<"BootNotification">;
export type ResetFromCsms16Soap = CsmsSoapCall16<"Reset">;
// @ts-expect-error BootNotification is sent by the Charge Point, not the Central System
export type BootFromCsms16Soap = CsmsSoapCall16<"BootNotification">;
// @ts-expect-error Reset is sent by the Central System, not the Charge Point
export type ResetFromStation16Soap = StationSoapCall16<"Reset">;
// @ts-expect-error LogStatusNotification is a JSON-only action of OCPP 1.6
export type LogStatusNotification16Soap = StationSoapCall16<"LogStatusNotification">;
// @ts-expect-error SecurityEventNotification is a JSON-only action of OCPP 1.6
export type SecurityEventNotification16Soap = StationSoapCall16<"SecurityEventNotification">;
// @ts-expect-error SignCertificate is a JSON-only action of OCPP 1.6
export type SignCertificate16Soap = StationSoapCall16<"SignCertificate">;
// @ts-expect-error SignedFirmwareStatusNotification is a JSON-only action of OCPP 1.6
export type SignedFirmwareStatus16Soap = StationSoapCall16<"SignedFirmwareStatusNotification">;
// @ts-expect-error CertificateSigned is a JSON-only action of OCPP 1.6
export type CertificateSigned16Soap = CsmsSoapCall16<"CertificateSigned">;
// @ts-expect-error DeleteCertificate is a JSON-only action of OCPP 1.6
export type DeleteCertificate16Soap = CsmsSoapCall16<"DeleteCertificate">;
// @ts-expect-error ExtendedTriggerMessage is a JSON-only action of OCPP 1.6
export type ExtendedTriggerMessage16Soap = CsmsSoapCall16<"ExtendedTriggerMessage">;
// @ts-expect-error GetInstalledCertificateIds is a JSON-only action of OCPP 1.6
export type GetInstalledCertificateIds16Soap = CsmsSoapCall16<"GetInstalledCertificateIds">;
// @ts-expect-error GetLog is a JSON-only action of OCPP 1.6
export type GetLog16Soap = CsmsSoapCall16<"GetLog">;
// @ts-expect-error InstallCertificate is a JSON-only action of OCPP 1.6
export type InstallCertificate16Soap = CsmsSoapCall16<"InstallCertificate">;
// @ts-expect-error SignedUpdateFirmware is a JSON-only action of OCPP 1.6
export type SignedUpdateFirmware16Soap = CsmsSoapCall16<"SignedUpdateFirmware">;
