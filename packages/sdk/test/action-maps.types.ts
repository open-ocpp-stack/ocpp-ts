import type {
  ActionName,
  ActionRole,
  CallAction,
  InitiatorOf,
  SendAction,
  Version,
  actionCatalog,
} from "../src/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type Has<U, Member> = [Member] extends [U] ? true : false;

export type VersionKeys = Expect<Equal<keyof typeof actionCatalog, Version>>;
export type RoleUnion = Expect<Equal<ActionRole, "cp" | "csms" | "local-controller">>;
// @ts-expect-error "station" is no longer a role
export type NoLegacyActionRole = Expect<Has<ActionRole, "station">>;

// @ts-expect-error OCPP 2.0 is not a supported version
export type UnsupportedVersion20 = ActionName<"2.0">;
// @ts-expect-error OCPP 1.5 is not a supported version
export type UnsupportedVersion15 = CallAction<"1.5", "cp">;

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
export type BootByCp = Expect<
  EachVersion<{
    "1.6": Has<CallAction<"1.6", "cp">, "BootNotification">;
    "2.0.1": Has<CallAction<"2.0.1", "cp">, "BootNotification">;
    "2.1": Has<CallAction<"2.1", "cp">, "BootNotification">;
  }>
>;
export type BootNotByCsms = Expect<
  Equal<
    | Has<CallAction<"1.6", "csms">, "BootNotification">
    | Has<CallAction<"2.0.1", "csms">, "BootNotification">
    | Has<CallAction<"2.1", "csms">, "BootNotification">,
    false
  >
>;
export type ResetByCsms = Expect<
  EachVersion<{
    "1.6": Has<CallAction<"1.6", "csms">, "Reset">;
    "2.0.1": Has<CallAction<"2.0.1", "csms">, "Reset">;
    "2.1": Has<CallAction<"2.1", "csms">, "Reset">;
  }>
>;
export type ResetNotByCp = Expect<
  Equal<
    | Has<CallAction<"1.6", "cp">, "Reset">
    | Has<CallAction<"2.0.1", "cp">, "Reset">
    | Has<CallAction<"2.1", "cp">, "Reset">,
    false
  >
>;
export type DataTransferByCp16 = Expect<Has<CallAction<"1.6", "cp">, "DataTransfer">>;
export type DataTransferByCsms16 = Expect<Has<CallAction<"1.6", "csms">, "DataTransfer">>;
export type PublishStatusByLocalController21 = Expect<
  Has<CallAction<"2.1", "local-controller">, "PublishFirmwareStatusNotification">
>;
export type PublishStatusNotByCp21 = Expect<
  Equal<Has<CallAction<"2.1", "cp">, "PublishFirmwareStatusNotification">, false>
>;
export type PublishStatusByLocalController201 = Expect<
  Has<CallAction<"2.0.1", "local-controller">, "PublishFirmwareStatusNotification">
>;
export type PublishStatusNotByCp201 = Expect<
  Equal<Has<CallAction<"2.0.1", "cp">, "PublishFirmwareStatusNotification">, false>
>;
export type NoLocalControllerIn16 = Expect<Equal<CallAction<"1.6", "local-controller">, never>>;
// @ts-expect-error "charger" is not an action role
export type UnknownRole = CallAction<"2.1", "charger">;

export type StreamIsSend21 = Expect<Equal<SendAction<"2.1">, "NotifyPeriodicEventStream">>;
export type StreamIsCpSend21 = Expect<Has<SendAction<"2.1", "cp">, "NotifyPeriodicEventStream">>;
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
  Equal<InitiatorOf<"2.1", "NotifyPeriodicEventStream">, "cp">
>;
export type DataTransferInitiators16 = Expect<
  Equal<InitiatorOf<"1.6", "DataTransfer">, "cp" | "csms">
>;
export type RemoteStartInitiatorAcrossVersions = Expect<
  Equal<InitiatorOf<"1.6" | "2.1", "RemoteStartTransaction">, "csms">
>;
export type BootInitiator201 = Expect<Equal<InitiatorOf<"2.0.1", "BootNotification">, "cp">>;
// @ts-expect-error NotifyPeriodicEventStream does not exist in OCPP 2.0.1
export type StreamInitiator201 = InitiatorOf<"2.0.1", "NotifyPeriodicEventStream">;
