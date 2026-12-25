// The station side of OCPP-S, one version per endpoint (ADR 0019): one logical session, whose CALLs
// are POSTed to the CSMS, and whose ChargePointService the host serves.
import type { Scheduler } from "@open-ocpp-stack/ocpp-ts/rpc";
import { createSoapEndpoint, openLogicalSession } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import type { SoapOfferOf } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import type { SoapVersion } from "./dialect.js";
import { normalizeCallback } from "./callbacks.js";
import { checkRequestMs, createSoapChannel } from "./channel.js";
import type { SoapFetch } from "./channel.js";
import { admit, plain } from "./http.js";
import type { SoapHttpRequest, SoapHttpResponse } from "./http.js";
import { dialectOfOffers } from "./offer.js";
import type { SoapSessionOf, SoapVersionOf } from "./offer.js";

type SoapOffers = Parameters<typeof createSoapEndpoint>[1]["offers"];
type EndpointOptions<O extends SoapOffers> = Parameters<typeof createSoapEndpoint<"station", O>>[1];
type SoapStationEndpoint<O extends SoapOffers> = ReturnType<
  typeof createSoapEndpoint<"station", O>
>;
type SessionOf<E> = ReturnType<
  typeof openLogicalSession<E & SoapStationEndpoint<SoapOffers>>
>["session"];

export interface SoapStationOptions<O extends SoapOffers> extends EndpointOptions<O> {
  /** The station's `chargeBoxIdentity`. */
  readonly identity: string;
  /** The CSMS's CentralSystemService: `https:`, or `http:` with `allowInsecureHttp`. */
  readonly csmsUrl: string;
  /**
   * The address of this station's ChargePointService, sent as `From` with every
   * request, where the CSMS sends its own. Without it, the CSMS cannot call.
   */
  readonly from?: string;
  /** Takes `http:` addresses. Off by default. */
  readonly allowInsecureHttp?: boolean;
  /** Sent with every CALL to `csmsUrl`, and to no other address. */
  readonly headers?: Readonly<Record<string, string>>;
  /**
   * Authenticates a request of the CSMS before any of its body is read;
   * `undefined` refuses it with HTTP 401. Required: `() => true` trusts anyone
   * who reaches the ChargePointService.
   */
  readonly authenticate: (request: SoapHttpRequest) => unknown;
  /** The headers of a 401, such as the host's `WWW-Authenticate` challenge (RFC 9110 §15.5.2). */
  readonly unauthorizedHeaders?: Readonly<Record<string, string>>;
  /** The HTTP client of the CALLs: `globalThis.fetch` by default. */
  readonly fetch?: SoapFetch;
  readonly notTransmitted?: (cause: unknown) => boolean;
  readonly soap?: {
    /** Bytes of a request or a response body. Default 262,144. */
    readonly maxBytes?: number;
    /** The longest a request of the CSMS waits for its reply. Default 60 s. */
    readonly requestMs?: number;
    /**
     * Reads the Faults of an Apache CXF peer, such as SteVe, as Faults, each
     * naming its deviations (#341): see the channel's `cxfFaults`. Off by default.
     */
    readonly cxfFaults?: boolean;
  };
}

export interface SoapStation<E> {
  readonly endpoint: E;
  /** The one session of the station, open from the start. */
  readonly session: SessionOf<E>;
  /** Answers a request the CSMS sent to the ChargePointService. Never rejects. */
  handle(request: SoapHttpRequest): Promise<SoapHttpResponse>;
  /** Ends the session; every later request gets 503. Idempotent. */
  close(): void;
}

/**
 * The options of a station of the offer of `V`, while `V` is generic: the
 * {@link SoapStationOptions} of every version, with that one offer.
 */
interface SoapStationOptionsOf<V extends SoapVersion> extends Omit<
  SoapStationOptions<SoapOffers>,
  "offers"
> {
  readonly offers: readonly [SoapOfferOf<V>];
}

/** The options of a station of the offer `F`, whose version may be a union. */
interface SoapStationOptionsOfOffer<F> extends Omit<SoapStationOptions<SoapOffers>, "offers"> {
  readonly offers: readonly [F];
}

/** A station of the offer of `V`, while `V` is generic: its session is that of `V` (#372). */
export interface SoapStationOf<V extends SoapVersion> extends Omit<
  SoapStation<SoapStationEndpoint<SoapOffers>>,
  "session"
> {
  readonly session: SoapSessionOf<V, "station">;
}

/**
 * Creates a station of OCPP-S, of the version of its one offer, its session open at once: no connection
 * backs it, so nothing is sent until a CALL is.
 *
 * @throws TypeError when an address is not one the transport may use, a bound
 * is malformed or `authenticate` is missing; what `createStation` throws
 * for the endpoint options; and when `offers` is not one offer of
 * `defineSoapOffer`.
 */
export function createSoapStation<const O extends SoapOffers>(
  options: SoapStationOptions<O>,
): SoapStation<SoapStationEndpoint<O>>;
/**
 * The same, from the offer of a generic version `V`, as
 * `defineSoapOffer({ version })` gives it: the session is that of `V`, for the
 * code that is generic in the version (#372). Once `V` is a literal, the first
 * signature applies.
 */
export function createSoapStation<V extends SoapVersion = never>(
  options: SoapStationOptionsOf<V>,
): SoapStationOf<V>;
/**
 * The same, from the offer of a version resolved to a union, such as
 * `"1.2" | "1.5"`: the session is that of one of those versions, and of no
 * other.
 */
export function createSoapStation<F extends SoapOfferOf<SoapVersion>>(
  options: SoapStationOptionsOfOffer<F>,
): SoapStationOf<SoapVersionOf<F>>;
export function createSoapStation(
  options:
    | SoapStationOptions<SoapOffers>
    | SoapStationOptionsOf<SoapVersion>
    | SoapStationOptionsOfOffer<SoapOfferOf<SoapVersion>>,
): SoapStation<SoapStationEndpoint<SoapOffers>> {
  const { identity, authenticate, soap = {} } = options;
  if (typeof identity !== "string" || identity === "") {
    throw new TypeError("A SOAP station needs its identity");
  }
  if (typeof authenticate !== "function") throw new TypeError("A SOAP station needs authenticate");
  const insecure = { allowInsecureHttp: options.allowInsecureHttp === true };
  const csms = normalizeCallback(options.csmsUrl, insecure);
  if (!csms.ok) throw new TypeError(`The csmsUrl is refused: ${csms.error}`);
  let from: string | undefined;
  if (options.from !== undefined) {
    const own = normalizeCallback(options.from, insecure);
    if (!own.ok) throw new TypeError(`The from address is refused: ${own.error}`);
    from = own.value;
  }
  const maxBytes = soap.maxBytes ?? 262_144;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new TypeError("maxBytes must be a positive integer");
  }
  const scheduler: Scheduler | undefined = options.scheduler;
  checkRequestMs(soap.requestMs);
  if (soap.cxfFaults !== undefined && typeof soap.cxfFaults !== "boolean") {
    throw new TypeError("cxfFaults must be a boolean");
  }
  // One offer either way: a tuple of a union of offers is one of a union of tuples.
  const endpoint = createSoapEndpoint("station", options as SoapStationOptions<SoapOffers>);
  const dialect = dialectOfOffers(options.offers);
  const headers = options.headers;
  const channel = createSoapChannel({
    dialect,
    role: "station",
    identity,
    fetch: options.fetch ?? ((url, init) => globalThis.fetch(url, init) as ReturnType<SoapFetch>),
    destination: () => (headers === undefined ? { url: csms.value } : { url: csms.value, headers }),
    ...(from !== undefined && { from }),
    limits: { maxBytes },
    ...(scheduler !== undefined && { scheduler }),
    ...(soap.requestMs !== undefined && { requestMs: soap.requestMs }),
    ...(soap.cxfFaults !== undefined && { cxfFaults: soap.cxfFaults }),
    ...(options.notTransmitted && { notTransmitted: options.notTransmitted }),
  });
  const { session } = openLogicalSession(endpoint, "station", {
    identity,
    channel: channel.channel,
    initiator: () => "local",
    reason: () => "closed",
  });
  let closed = false;
  return Object.freeze({
    endpoint,
    session: session as SessionOf<SoapStationEndpoint<SoapOffers>>,
    async handle(request: SoapHttpRequest): Promise<SoapHttpResponse> {
      try {
        if (closed) return plain(503);
        const admitted = await admit(request, {
          authenticate,
          maxBytes,
          role: "station",
          dialect,
          unauthorized: options.unauthorizedHeaders,
        });
        if (!("message" in admitted)) return admitted;
        const answer = await channel.request(admitted.message, request.signal, admitted.raw);
        return {
          status: answer.status,
          headers: { "content-type": answer.contentType },
          body: answer.body,
        };
      } catch {
        return plain(500);
      }
    },
    close() {
      closed = true;
      channel.close();
    },
  });
}
