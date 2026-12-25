import { deepFreeze } from "./deep-freeze.js";
import { actionCatalog as generatedActionCatalog } from "./generated/actions.js";
import type { jsonOnlyActions } from "./generated/bindings.js";
import type * as v12 from "./generated/v12.js";
import type * as v12soap from "./generated/v12-soap.js";
import type * as v15 from "./generated/v15.js";
import type * as v15soap from "./generated/v15-soap.js";
import type * as v16 from "./generated/v16.js";
import type * as v16soap from "./generated/v16-soap.js";
import type * as v201 from "./generated/v201.js";
import type * as v21 from "./generated/v21.js";

/**
 * The OCPP versions the SDK has models for. Having a model does not mean that a
 * session can offer the version: {@link ProtocolProfile} lists those it can.
 */
export type Version = "1.2" | "1.5" | "1.6" | "2.0.1" | "2.1";
export type Binding = "json" | "soap";
export type Role = "station" | "csms";
export type BindingFor<V extends Version> = V extends "1.2" | "1.5" | "1.6" ? Binding : "json";

/**
 * The profiles a session can have. The JSON binding of OCPP 1.2 and 1.5 is the
 * one this project derives (ADR 0008), not an OCA one; their SOAP binding is
 * the OCA's.
 */
export type ProtocolProfile =
  | { readonly version: "1.2"; readonly binding: "json" }
  | { readonly version: "1.2"; readonly binding: "soap" }
  | { readonly version: "1.5"; readonly binding: "json" }
  | { readonly version: "1.5"; readonly binding: "soap" }
  | { readonly version: "1.6"; readonly binding: "json" }
  | { readonly version: "1.6"; readonly binding: "soap" }
  | { readonly version: "2.0.1"; readonly binding: "json" }
  | { readonly version: "2.1"; readonly binding: "json" };

export type JsonProfile = Extract<ProtocolProfile, { binding: "json" }>;

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

type ActionCatalog = typeof generatedActionCatalog;
type Direction = { readonly sender: ActionRole; readonly receiver: ActionRole };
type DirectionsOf<
  V extends Version,
  A,
  Kind extends "CALL" | "SEND",
> = A extends keyof ActionCatalog[V]
  ? ActionCatalog[V][A] extends { readonly [K in Kind]: readonly (infer D extends Direction)[] }
    ? D
    : never
  : never;
type JsonOnlyActions = typeof jsonOnlyActions;
// Every string for a version without a SOAP binding: none of its actions is left.
type ActionsNotOnSoap<V extends Version> = V extends keyof JsonOnlyActions
  ? JsonOnlyActions[V][number]
  : string;
type ActionsOn<V extends Version, B extends Binding> = V extends Version
  ? B extends "json"
    ? keyof ActionCatalog[V] & string
    : Exclude<keyof ActionCatalog[V] & string, ActionsNotOnSoap<V>>
  : never;
type ActionsWith<
  V extends Version,
  Kind extends "CALL" | "SEND",
  Sender extends ActionRole,
  B extends Binding,
> = V extends Version
  ? {
      [A in ActionsOn<V, B>]: [
        Extract<DirectionsOf<V, A, Kind>, { readonly sender: Sender }>,
      ] extends [never]
        ? never
        : A;
    }[ActionsOn<V, B>]
  : never;

/** Party that can send an OCPP-J message, including the OCPP 2.x Local Controller. */
export type ActionRole = "station" | "csms" | "local-controller";

/**
 * Every action of version `V` on binding `B`, whether it is sent as CALL or as
 * SEND. Unions of versions or bindings give the actions of every valid pair.
 */
export type ActionName<V extends Version, B extends BindingFor<V> = "json"> = ActionsOn<V, B>;

/** Actions that `Sender` may initiate as a CALL in version `V` on binding `B`. */
export type CallAction<
  V extends Version,
  Sender extends ActionRole,
  B extends BindingFor<V> = "json",
> = ActionsWith<V, "CALL", Sender, B>;

/**
 * Actions that `Sender` may send as a SEND in version `V` on binding `B`;
 * `never` before 2.1 and on SOAP.
 */
export type SendAction<
  V extends Version,
  Sender extends ActionRole = ActionRole,
  B extends BindingFor<V> = "json",
> = ActionsWith<V, "SEND", Sender, B>;

/** Roles that may initiate action `A` in version `V`, as CALL or as SEND. */
export type InitiatorOf<V extends Version, A extends ActionName<V>> = V extends Version
  ? (DirectionsOf<V, A, "CALL"> | DirectionsOf<V, A, "SEND">)["sender"]
  : never;

type CallRequestMaps = {
  readonly "1.2": v12.CallRequests;
  readonly "1.5": v15.CallRequests;
  readonly "1.6": v16.CallRequests;
  readonly "2.0.1": v201.CallRequests;
  readonly "2.1": v21.CallRequests;
};
type CallResponseMaps = {
  readonly "1.2": v12.CallResponses;
  readonly "1.5": v15.CallResponses;
  readonly "1.6": v16.CallResponses;
  readonly "2.0.1": v201.CallResponses;
  readonly "2.1": v21.CallResponses;
};
// Generated from the SOAP dialect of each version (ADR 0020): types only, built
// from the OCPP-J ones where the WSDL differs.
type SoapCallRequestMaps = {
  readonly "1.2": v12soap.CallRequests;
  readonly "1.5": v15soap.CallRequests;
  readonly "1.6": v16soap.CallRequests;
};
type SoapCallResponseMaps = {
  readonly "1.2": v12soap.CallResponses;
  readonly "1.5": v15soap.CallResponses;
  readonly "1.6": v16soap.CallResponses;
};
type PayloadIn<
  Maps extends Partial<Record<Version, object>>,
  V extends Version,
  A,
> = V extends Version
  ? V extends keyof Maps
    ? A extends keyof Maps[V]
      ? Maps[V][A]
      : never
    : never
  : never;

/**
 * Request payload of CALL action `A` in version `V` on binding `B`, JSON by
 * default, whoever initiates it. On SOAP, it is the message of the WSDL.
 */
export type RequestOf<
  V extends Version,
  A extends CallAction<V, ActionRole, B>,
  B extends BindingFor<V> = "json",
> = B extends "soap" ? PayloadIn<SoapCallRequestMaps, V, A> : PayloadIn<CallRequestMaps, V, A>;

/**
 * Response payload of CALL action `A` in version `V` on binding `B`, JSON by
 * default, whoever initiates it. On SOAP, it is the message of the WSDL.
 */
export type ResponseOf<
  V extends Version,
  A extends CallAction<V, ActionRole, B>,
  B extends BindingFor<V> = "json",
> = B extends "soap" ? PayloadIn<SoapCallResponseMaps, V, A> : PayloadIn<CallResponseMaps, V, A>;

type SendPayloadMaps = {
  readonly "1.2": v12.SendPayloads;
  readonly "1.5": v15.SendPayloads;
  readonly "1.6": v16.SendPayloads;
  readonly "2.0.1": v201.SendPayloads;
  readonly "2.1": v21.SendPayloads;
};

/** Payload of SEND action `A` in version `V`; no action qualifies before 2.1. */
export type SendPayloadOf<V extends Version, A extends SendAction<V, ActionRole>> = PayloadIn<
  SendPayloadMaps,
  V,
  A
>;

/** Deeply frozen catalog of JSON actions per version, with CALL and SEND directions. */
export const actionCatalog: ActionCatalog = deepFreeze(generatedActionCatalog);

export { type Draft, isNonEmpty, type NonEmpty } from "./draft.js";
export {
  type FeatureProfile16,
  featureProfileOf16,
  featureProfiles16,
  parseSupportedFeatureProfiles,
} from "./feature-profiles.js";
