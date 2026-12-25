// The WebSocket subprotocol of OCPP-J, which gives the version of a connection:
// "The OCPP version MUST be specified in the Sec-Websocket-Protocol field"
// (J16 §3.1.2, J201 §3.1.2, J21 §3.1.2). The only table of these tokens: the
// WebSocket transport reads it too.
// OCPP 1.2 and 1.5 have the `ocpp1.2` and `ocpp1.5` of J16 §3.1.2 (Table 1),
// which names them and no binding: their JSON binding is this project's
// derivation (ADR 0008), not an OCA one (#90).
import type { Version } from "../model/index.js";
import { isVersion } from "./frames.js";

const tokens = Object.freeze({
  "1.2": "ocpp1.2",
  "1.5": "ocpp1.5",
  "1.6": "ocpp1.6",
  "2.0.1": "ocpp2.0.1",
  "2.1": "ocpp2.1",
} as const satisfies { readonly [V in Version]: `ocpp${V}` });

/** The subprotocol token of `V`, as `Sec-WebSocket-Protocol` carries it. */
export type Subprotocol<V extends Version = Version> = (typeof tokens)[V];

const versions: ReadonlyMap<string, Version> = new Map(
  Object.entries(tokens).map(([version, token]) => [token, version as Version]),
);

/**
 * The subprotocol token of an OCPP version: `ocpp2.0.1` for `"2.0.1"`. Throws
 * `TypeError` on an unknown version, like `decodeFrame`.
 */
export function subprotocolOf<V extends Version>(version: V): Subprotocol<V> {
  if (!isVersion(version)) throw new TypeError(`Unknown OCPP version "${String(version)}"`);
  return tokens[version];
}

/**
 * The OCPP version that a negotiated subprotocol token names, or `undefined`
 * for any other: `ocpp2.0`, which this SDK does not support, an unknown token,
 * and an empty or absent one, which names no version. The match is exact, case
 * included, and takes one token, not a whole `Sec-WebSocket-Protocol` list.
 */
export function versionOfSubprotocol(token: string | null | undefined): Version | undefined {
  return typeof token === "string" ? versions.get(token) : undefined;
}
