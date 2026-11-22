// Action authorization: whether an action may travel in a frame between two roles.
import { actionCatalog } from "../model/index.js";
import type { ActionRole, Result, Version } from "../model/index.js";
import { authorizationCodes } from "./codes.js";
import type { AuthorizationErrorCode, AuthorizationReason } from "./codes.js";

/** Frames that carry an action in version `V`: SEND exists from OCPP 2.1 on. */
export type AuthorizationFrame<V extends Version> = V extends "2.1" ? "call" | "send" : "call";

interface InputOf<V extends Version> {
  readonly version: V;
  /** Action name as received; any string, an unknown one is a failure. */
  readonly action: string;
  readonly frame: AuthorizationFrame<NoInfer<V>>;
  readonly sender: ActionRole;
  readonly receiver: ActionRole;
}

/** An action, the frame that carries it and the roles it travels between. */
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

type Route = { readonly sender: ActionRole; readonly receiver: ActionRole };
type Routes = { readonly CALL: readonly Route[]; readonly SEND: readonly Route[] };

const roles: readonly unknown[] = ["station", "csms", "local-controller"] satisfies ActionRole[];

const describe = (value: unknown) =>
  typeof value === "string" ? JSON.stringify(value) : typeof value;

/**
 * Checks that `action` is an action of `version`, carried by `frame`, from
 * `sender` to `receiver`, against the action catalog. Separate from schema
 * validity: it reads no payload and loads no schema.
 *
 * Never throws for any string action: an action the version does not list
 * is an `unknown-action` failure, with no version conversion.
 *
 * @throws TypeError when the action is not a string, or the version, frame or
 * a role is not one of its known values, or the frame is `send` before 2.1.
 */
export function authorizeAction<V extends Version>(
  input: InputOf<V>,
): Result<void, AuthorizationFailure<V>> {
  const { version, action, frame, sender, receiver } = input;
  if (typeof version !== "string" || !Object.hasOwn(actionCatalog, version)) {
    throw new TypeError(`Unknown OCPP version ${describe(version)}`);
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
  // Own keys only: `toString` or `__proto__` is an unknown action.
  const routes = Object.hasOwn(catalog, action)
    ? catalog[action]?.[frame === "call" ? "CALL" : "SEND"]
    : undefined;
  const reason: AuthorizationReason | undefined =
    routes === undefined
      ? "unknown-action"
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
