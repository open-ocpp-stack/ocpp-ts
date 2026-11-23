import type {
  ActionName,
  ActionRole,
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
