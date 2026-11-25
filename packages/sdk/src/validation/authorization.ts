// Action authorization: whether an action may travel in a frame between two roles.
import { jsonOnlyActions } from "../model/generated/bindings.js";
import { actionCatalog } from "../model/index.js";
import type { ActionRole, BindingFor, Result, Version } from "../model/index.js";
import { authorizationCodes } from "./codes.js";
import type { AuthorizationErrorCode, AuthorizationReason } from "./codes.js";
import { checkAction, registeredActions, roles } from "./extensions.js";
import type { ValidationExtensions } from "./extensions.js";

/** Frames that carry an action in version `V`: SEND exists from OCPP 2.1 on. */
export type AuthorizationFrame<V extends Version> = V extends "2.1" ? "call" | "send" : "call";

interface InputOf<V extends Version> {
  readonly version: V;
  /** Binding the frame travels on; `json` by default. */
  readonly binding?: BindingFor<NoInfer<V>>;
  /** Action name as received; any string, an unknown one is a failure. */
  readonly action: string;
  readonly frame: AuthorizationFrame<NoInfer<V>>;
  readonly sender: ActionRole;
  readonly receiver: ActionRole;
}

/** An action, its binding, the frame that carries it and the roles it travels between. */
export type AuthorizationInput<V extends Version = Version> = V extends Version
  ? InputOf<V>
  : never;

/** Why an action was refused, with the OCPP error code of its version. */
export interface AuthorizationFailure<V extends Version = Version> {
  readonly version: V;
  readonly action: string;
  readonly frame: AuthorizationFrame<V>;
  readonly reason: AuthorizationReason;
  readonly code: AuthorizationErrorCode<V>;
}

/** Registries whose actions are authorized along their declared routes. */
export interface AuthorizationOptions<V extends Version = Version> {
  /** Registered actions travel as CALL on JSON only; a catalog action name is a `TypeError`. */
  readonly extensions?: ValidationExtensions<V>;
}

type Route = { readonly sender: ActionRole; readonly receiver: ActionRole };
type JsonOnly = Readonly<Partial<Record<Version, readonly string[]>>>;
type Routes = { readonly CALL: readonly Route[]; readonly SEND: readonly Route[] };

const describe = (value: unknown) =>
  typeof value === "string" ? JSON.stringify(value) : typeof value;

/**
 * Checks that `action` is an action of `version` on `binding`, carried by
 * `frame`, from `sender` to `receiver`, against the action catalog. Separate
 * from schema validity: it reads no payload and loads no schema. Actions
 * registered in `options.extensions` are authorized along their routes, as CALL
 * on JSON only.
 *
 * Never throws for any string action: an action the version does not list
 * is an `unknown-action` failure, with no version conversion. An action that
 * SOAP does not carry, such as the 11 actions of the OCPP 1.6 Security
 * Whitepaper, is a `binding-not-supported` failure there in any direction.
 *
 * @throws TypeError when the action is not a string, or the version, frame or
 * a role is not one of its known values, or the version has no such binding,
 * or the frame is `send` before 2.1 or on SOAP, or a registered action is
 * malformed, duplicated or a catalog action.
 */
export function authorizeAction<V extends Version>(
  input: InputOf<V>,
  options?: AuthorizationOptions<NoInfer<V>>,
): Result<void, AuthorizationFailure<V>> {
  const { version, binding = "json", action, frame, sender, receiver } = input;
  if (typeof version !== "string" || !Object.hasOwn(actionCatalog, version)) {
    throw new TypeError(`Unknown OCPP version ${describe(version)}`);
  }
  const soap = binding === "soap" && Object.hasOwn(jsonOnlyActions, version);
  if (!(binding === "json" || soap)) {
    throw new TypeError(`OCPP ${version} has no ${describe(binding)} binding`);
  }
  if (!(frame === "call" || (frame === "send" && version === "2.1"))) {
    throw new TypeError(`OCPP ${version} has no ${describe(frame)} frame for an action`);
  }
  if (!roles.includes(sender) || !roles.includes(receiver)) {
    throw new TypeError(`Unknown role ${describe(roles.includes(sender) ? receiver : sender)}`);
  }
  if (typeof action !== "string") {
    throw new TypeError(`Action must be a string, got ${typeof action}`);
  }
  const catalog = actionCatalog[version] as Readonly<Record<string, Routes>>;
  // Checked, never copied: the registry is scanned on every call.
  const registered = registeredActions(version, options?.extensions, checkAction).get(action);
  // Own keys only: `toString` or `__proto__` is an unknown action.
  const routes = Object.hasOwn(catalog, action)
    ? catalog[action]?.[frame === "call" ? "CALL" : "SEND"]
    : registered && (frame === "call" ? registered.routes : []);
  const jsonOnly =
    registered !== undefined || (jsonOnlyActions as JsonOnly)[version]?.includes(action);
  const reason: AuthorizationReason | undefined =
    routes === undefined
      ? "unknown-action"
      : soap && jsonOnly
        ? "binding-not-supported"
        : routes.length === 0
          ? "wrong-frame"
          : routes.some((route) => route.sender === sender && route.receiver === receiver)
            ? undefined
            : "direction-not-allowed";
  if (reason === undefined) {
    return { ok: true, value: undefined };
  }
  const codes = authorizationCodes[version] as Readonly<
    Record<AuthorizationReason, AuthorizationErrorCode<V>>
  >;
  return { ok: false, error: { version, action, frame, reason, code: codes[reason] } };
}
