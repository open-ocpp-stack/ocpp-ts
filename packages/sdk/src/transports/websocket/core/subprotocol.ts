// The WebSocket subprotocol of a connection, which gives its OCPP version.
// "The OCPP version MUST be specified in the Sec-Websocket-Protocol field" and
// the client lists them "in order of preference": J16 §3.1.2–3.1.3 (1.6),
// J201 §3.1.2 (2.0.1), J21 §3.1.2 (2.1). Strict: never a default version.
import type { Result, Version } from "../../../model/index.js";
import { firstCommonOffer } from "../../../rpc/endpoint.js";
import type { HandshakeFailure } from "../../../rpc/handshake.js";

type JsonVersion = "1.6" | "2.0.1" | "2.1";

const tokens: Readonly<Record<JsonVersion, string>> = Object.freeze({
  "1.6": "ocpp1.6",
  "2.0.1": "ocpp2.0.1",
  "2.1": "ocpp2.1",
});

// OCPP 1.2 and 1.5 have sessions but no token here, which is #90.
const tokenOf: Readonly<Partial<Record<Version, string>>> = tokens;

/** The version of a token this SDK speaks over JSON; matched as is, case included. */
function versionOf(token: string): JsonVersion | undefined {
  for (const [version, known] of Object.entries(tokens)) {
    if (known === token) return version as JsonVersion;
  }
  return undefined;
}

/**
 * The subprotocol tokens of `versions`, in order. A programmer error throws
 * before any I/O: OCPP 1.2 and 1.5 have sessions, on the memory link, but no
 * token, which waits for #90.
 *
 * @throws TypeError when a version has no token.
 */
export function subprotocolsOf(versions: readonly Version[]): readonly string[] {
  return versions.map((version) => {
    const token = tokenOf[version];
    if (token === undefined) throw new TypeError(`OCPP ${version} has no WebSocket subprotocol`);
    return token;
  });
}

/** The tokens of a Sec-WebSocket-Protocol header, in order; none without one. */
export function parseProtocols(value: string | null | undefined): readonly string[] {
  if (value === null || value === undefined) return [];
  return value
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token !== "");
}

/**
 * CSMS side: the first token of `offered`, in the station's order, whose version
 * the CSMS offers too, by the order rule of `negotiate`. Tokens this SDK does not
 * know are skipped. When none is acceptable, the CSMS "MUST complete the
 * WebSocket handshake with a response without a Sec-WebSocket-Protocol header and
 * then immediately close" (J16 §3.2, J201 §3.2, J21 §3.3): the caller does that.
 * That a station offering no token falls under it is an interpretation; that the
 * first acceptable one is chosen is implementation policy (no edition says so).
 */
export function selectSubprotocol<O extends { readonly version: Version }>(
  offered: readonly string[],
  offers: readonly O[],
): Result<{ readonly subprotocol: string; readonly offer: O }, HandshakeFailure> {
  const known = offered.flatMap((subprotocol) => {
    const version = versionOf(subprotocol);
    return version === undefined ? [] : [{ version, subprotocol }];
  });
  const common = firstCommonOffer(known, offers);
  if (common !== undefined) {
    return { ok: true, value: { subprotocol: common.station.subprotocol, offer: common.csms } };
  }
  if (offered.length === 0) return { ok: false, error: { kind: "subprotocol-absent" } };
  return {
    ok: false,
    error: { kind: "subprotocol-mismatch", offered: Object.freeze(reported(offered)) },
  };
}

// An RFC 7230 §3.2.6 token, of at most 32 characters.
const reportedToken = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,32}$/;
const MAX_REPORTED_TOKENS = 8;

/**
 * Implementation policy: the tokens of a peer's header reported in an event are
 * metadata, bounded. At most 8 are kept, each only when it is a token of at most
 * 32 characters; the others are dropped, never truncated.
 */
function reported(offered: readonly string[]): string[] {
  return offered.filter((token) => reportedToken.test(token)).slice(0, MAX_REPORTED_TOKENS);
}

/**
 * Station side: the first of `offers` whose token the server selected, which
 * must be one of them. Implementation policy: what a client does when the
 * server selects none, or another one, is "Not found" in the pinned sources.
 */
export function checkSelected<O extends { readonly version: Version }>(
  selected: string | undefined,
  offers: readonly O[],
): Result<O, HandshakeFailure> {
  if (selected === undefined || selected === "") {
    return { ok: false, error: { kind: "subprotocol-absent" } };
  }
  const offer = offers.find(({ version }) => tokenOf[version] === selected);
  if (offer !== undefined) return { ok: true, value: offer };
  const offered = offers.flatMap(({ version }) => tokenOf[version] ?? []);
  return {
    ok: false,
    error: { kind: "subprotocol-mismatch", offered: Object.freeze(offered), selected },
  };
}
