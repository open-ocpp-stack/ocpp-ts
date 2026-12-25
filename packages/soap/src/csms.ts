// The CSMS side of OCPP-S, one version per endpoint (ADR 0019): the five steps of a request, a logical
// session per station identity, the callback address, and the expiry.
import {
  createSoapEndpoint,
  openLogicalSession,
  systemScheduler,
} from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import type { LogicalEnd, SoapOfferOf } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import { normalizeCallback } from "./callbacks.js";
import type { CallbackPolicy, CallbackRefusal } from "./callbacks.js";
import { checkRequestMs, createSoapChannel } from "./channel.js";
import type { SoapChannel, SoapFetch } from "./channel.js";
import { decodeSoap } from "./codec.js";

import { admit, faultAnswer, plain } from "./http.js";
import type { SoapHttpRequest, SoapHttpResponse } from "./http.js";
import { dialectOfOffers } from "./offer.js";
import type { SoapDialect, SoapVersion } from "./dialect.js";
import type { SoapSessionOf, SoapVersionOf } from "./offer.js";

type EndpointOptions<O extends SoapOffers> = Parameters<typeof createSoapEndpoint<"csms", O>>[1];
type SoapOffers = Parameters<typeof createSoapEndpoint>[1]["offers"];
type SoapCsmsEndpoint<O extends SoapOffers> = ReturnType<typeof createSoapEndpoint<"csms", O>>;
type SessionOf<E> = ReturnType<
  typeof openLogicalSession<E & SoapCsmsEndpoint<SoapOffers>>
>["session"];

const MINUTE = 60_000;
/** ADR 0019, D2: the least a session stays without activity. */
const MIN_IDLE_MS = 15 * MINUTE;
const DEFAULT_MAX_BYTES = 262_144;

/** A callback address that was not taken: never the address itself. */
export interface CallbackRefusedEvent {
  readonly identity: string;
  readonly reason: CallbackRefusal;
}

export interface SoapCsmsOptions<O extends SoapOffers> extends EndpointOptions<O> {
  /**
   * Step 1: authenticates the HTTP request before any of its body is read,
   * with the principal it gives; `undefined` refuses it with HTTP 401. A throw
   * or a rejection answers 500. HTTP Basic, mTLS or a trusted proxy's
   * assertion are the host's: the transport implements none.
   */
  readonly authenticate: (request: SoapHttpRequest) => unknown;
  /**
   * Step 3: whether `principal` may act for the station `identity` the
   * envelope names. Only `true` authorizes; a throw or a rejection refuses.
   */
  readonly authorizeIdentity: (
    principal: unknown,
    identity: string,
  ) => boolean | PromiseLike<boolean>;
  /**
   * Step 4: whether the CSMS may call the address a station advertises in
   * `From`, normalized; only for an identity step 3 authorized. Required: there
   * is no default trust. `() => true` is for test benches only: it lets any
   * station make the CSMS send requests to any address.
   */
  readonly acceptCallback: CallbackPolicy;
  /**
   * The headers of a 401, such as the `WWW-Authenticate` challenge RFC 9110
   * §15.5.2 requires: the host's scheme, which the transport does not choose.
   */
  readonly unauthorizedHeaders?: Readonly<Record<string, string>>;
  /** Takes `http:` callback addresses too. Off by default. */
  readonly allowInsecureHttp?: boolean;
  /**
   * The credentials of the CALLs to `url`, for that station and that address
   * alone. Nothing received is ever reused for a callback.
   */
  readonly callbackHeaders?: (
    identity: string,
    url: string,
  ) => Readonly<Record<string, string>> | undefined;
  /**
   * Initializes each session, once, when its identity's first request is
   * authorized: where its handlers are registered. It may be asynchronous; the
   * requests of that identity wait for it, and the session is operational only
   * once it settles. If it throws or rejects, the session is ended and removed,
   * and the waiting requests are answered with a Receiver Fault.
   */
  readonly onSession?: (
    session: SessionOf<SoapCsmsEndpoint<O>>,
    identity: string,
  ) => void | PromiseLike<void>;
  /** Tells a callback address that was not taken. Its throw goes nowhere. */
  readonly onCallbackRefused?: (event: CallbackRefusedEvent) => void;
  /** The HTTP client of the CALLs: `globalThis.fetch` by default. */
  readonly fetch?: SoapFetch;
  /** As the channel's: whether a rejection of `fetch` proves nothing was sent. */
  readonly notTransmitted?: (cause: unknown) => boolean;
  readonly soap?: {
    /** Bytes of a request or a response body. Default 262,144. */
    readonly maxBytes?: number;
    /** The longest a request waits for its reply. Default 60 s. */
    readonly requestMs?: number;
    /**
     * Reads the Faults of an Apache CXF peer, such as SteVe, as Faults, each
     * naming its deviations (#341): see the channel's `cxfFaults`. Off by default.
     */
    readonly cxfFaults?: boolean;
    /** The least a session lasts without activity. Default and minimum: 15 minutes. */
    readonly idleMs?: number;
    /** Sessions at a time; a new identity past it is refused. Default 1,024. */
    readonly maxSessions?: number;
  };
}

export interface SoapCsms<E> {
  /** For `onEvent`, and the handlers of each session it opens. */
  readonly endpoint: E;
  /** Answers one HTTP request. Never rejects. */
  handle(request: SoapHttpRequest): Promise<SoapHttpResponse>;
  /** Ends the session of `identity`, or every session; once stopped, every request gets 503. */
  close(identity?: string): void;
  /** The identities with a session. */
  sessions(): readonly string[];
}

interface Station {
  readonly soap: SoapChannel;
  /** The ticket of the request that created it: older verdicts are not its. */
  readonly createdOrder: number;
  /**
   * Settles true once `onSession` succeeded; false if it failed or the session
   * ended first, whichever comes first: never left pending by an end.
   */
  ready: Promise<boolean>;
  /** Settles `ready` false: called by the end of the session. */
  terminate: () => void;
  /** The accepted callback address, and the ticket of the verdict that set it. */
  callback: string | undefined;
  callbackOrder: number;
  idleMs: number;
  cancelIdle: () => void;
  end: LogicalEnd;
}

/** What step 4 made of an advertised address. */
type Verdict = { readonly url: string } | { readonly refused: CallbackRefusal };

const checkCount = (value: number | undefined, name: string, fallback: number) => {
  const count = value ?? fallback;
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return count;
};

/**
 * The options of a CSMS of the offer of `V`, while `V` is generic: the
 * {@link SoapCsmsOptions} of every version, with that one offer, and
 * `onSession` given the session of `V` (#372).
 */
interface SoapCsmsOptionsOf<V extends SoapVersion> extends Omit<
  SoapCsmsOptions<SoapOffers>,
  "offers" | "onSession"
> {
  readonly offers: readonly [SoapOfferOf<V>];
  readonly onSession?: (
    session: SoapSessionOf<V, "csms">,
    identity: string,
  ) => void | PromiseLike<void>;
}

/** The options of a CSMS of the offer `F`, whose version may be a union. */
interface SoapCsmsOptionsOfOffer<F> extends Omit<
  SoapCsmsOptions<SoapOffers>,
  "offers" | "onSession"
> {
  readonly offers: readonly [F];
  readonly onSession?: (
    session: SoapSessionOf<SoapVersionOf<F>, "csms">,
    identity: string,
  ) => void | PromiseLike<void>;
}

/**
 * Creates a CSMS of OCPP-S, of the version of its one offer. Each request goes through five steps, and is
 * answered at the first that refuses it: authentication, decoding, identity
 * authorization, the callback address, then the session of its identity.
 *
 * @throws TypeError when a required function is missing or a bound malformed,
 * what `createCsms` throws for the endpoint options, and when `offers` is not
 * one offer of `defineSoapOffer`.
 */
export function createSoapCsms<const O extends SoapOffers>(
  options: SoapCsmsOptions<O>,
): SoapCsms<SoapCsmsEndpoint<O>>;
/**
 * The same, from the offer of a generic version `V`, as
 * `defineSoapOffer({ version })` gives it: `onSession` is given the session of
 * `V`, for the code that is generic in the version (#372). Once `V` is a
 * literal, the first signature applies.
 */
export function createSoapCsms<V extends SoapVersion = never>(
  options: SoapCsmsOptionsOf<V>,
): SoapCsms<SoapCsmsEndpoint<SoapOffers>>;
/**
 * The same, from the offer of a version resolved to a union, such as
 * `"1.2" | "1.5"`: `onSession` is given the session of one of those versions,
 * and of no other.
 */
export function createSoapCsms<F extends SoapOfferOf<SoapVersion>>(
  options: SoapCsmsOptionsOfOffer<F>,
): SoapCsms<SoapCsmsEndpoint<SoapOffers>>;
export function createSoapCsms(
  options:
    | SoapCsmsOptions<SoapOffers>
    | SoapCsmsOptionsOf<SoapVersion>
    | SoapCsmsOptionsOfOffer<SoapOfferOf<SoapVersion>>,
): SoapCsms<SoapCsmsEndpoint<SoapOffers>> {
  const { authenticate, authorizeIdentity, acceptCallback, soap = {} } = options;
  for (const [name, value] of [
    ["authenticate", authenticate],
    ["authorizeIdentity", authorizeIdentity],
    ["acceptCallback", acceptCallback],
  ] as const) {
    if (typeof value !== "function") throw new TypeError(`A SOAP CSMS needs ${name}`);
  }
  const maxBytes = checkCount(soap.maxBytes, "maxBytes", DEFAULT_MAX_BYTES);
  const maxSessions = checkCount(soap.maxSessions, "maxSessions", 1024);
  const minIdleMs = Math.max(checkCount(soap.idleMs, "idleMs", MIN_IDLE_MS), MIN_IDLE_MS);
  checkRequestMs(soap.requestMs);
  if (soap.cxfFaults !== undefined && typeof soap.cxfFaults !== "boolean") {
    throw new TypeError("cxfFaults must be a boolean");
  }
  const scheduler = options.scheduler ?? systemScheduler;
  const fetchFn: SoapFetch =
    options.fetch ?? ((url, init) => globalThis.fetch(url, init) as ReturnType<SoapFetch>);
  // One offer either way: a tuple of a union of offers is one of a union of tuples.
  const endpoint = createSoapEndpoint("csms", options as SoapCsmsOptions<SoapOffers>);
  const dialect = dialectOfOffers(options.offers);
  const stations = new Map<string, Station>();
  /**
   * The identities with a request in progress, and the ticket at which their
   * session last ended: a request whose ticket is not newer may not recreate it.
   * An entry lives only while a request of its identity does.
   */
  const inFlight = new Map<string, { count: number; endedAt: number }>();
  let order = 0;
  let stopped = false;

  const tellRefused = (identity: string, reason: CallbackRefusal) => {
    try {
      options.onCallbackRefused?.({ identity, reason });
    } catch {
      // The application's listener: nothing to do with its failure.
    }
  };

  function arm(identity: string, station: Station): void {
    station.cancelIdle();
    station.cancelIdle = scheduler.schedule(station.idleMs, () => {
      // Never for inactivity while an exchange is in progress (ADR 0019, D2).
      if (station.soap.busy > 0) return arm(identity, station);
      station.end = "expired";
      end(identity, station);
    });
  }

  function end(identity: string, station: Station): void {
    if (stations.get(identity) !== station) return;
    stations.delete(identity);
    const pending = inFlight.get(identity);
    if (pending !== undefined) pending.endedAt = order;
    station.cancelIdle();
    station.terminate();
    station.soap.close();
  }

  function open(identity: string, ticket: number): Station | undefined {
    const found = stations.get(identity);
    if (found !== undefined) return found;
    if (stations.size >= maxSessions) return undefined;
    let station!: Station;
    const touched: SoapFetch = (url, init) => {
      arm(identity, station);
      const answer = fetchFn(url, init);
      void Promise.resolve(answer).then(
        () => stations.get(identity) === station && arm(identity, station),
        () => {},
      );
      return answer;
    };
    const channel = createSoapChannel({
      dialect,
      role: "csms",
      identity,
      fetch: touched,
      destination: () => {
        const url = station.callback;
        if (url === undefined) return undefined;
        const headers = options.callbackHeaders?.(identity, url);
        return headers === undefined ? { url } : { url, headers };
      },
      limits: { maxBytes },
      scheduler,
      ...(soap.requestMs !== undefined && { requestMs: soap.requestMs }),
      ...(soap.cxfFaults !== undefined && { cxfFaults: soap.cxfFaults }),
      ...(options.notTransmitted && { notTransmitted: options.notTransmitted }),
    });
    station = {
      soap: channel,
      createdOrder: ticket,
      ready: Promise.resolve(false),
      terminate: () => {},
      callback: undefined,
      callbackOrder: 0,
      idleMs: minIdleMs,
      cancelIdle: () => {},
      end: "closed",
    };
    // Registered before the session opens, so that a concurrent request of the
    // identity finds it, and waits for the same initialization.
    stations.set(identity, station);
    let session: SessionOf<SoapCsmsEndpoint<SoapOffers>>;
    try {
      ({ session } = openLogicalSession(endpoint, "csms", {
        identity,
        channel: channel.channel,
        initiator: () => "local",
        reason: () => station.end,
      }));
    } catch (error) {
      stations.delete(identity);
      channel.close();
      throw error;
    }
    const onSession = options.onSession;
    const ended = new Promise<boolean>((resolve) => {
      station.terminate = () => resolve(false);
    });
    const initialized = (async () => {
      await onSession?.(session, identity);
      return true;
    })().then(
      (ready) => ready,
      () => {
        // Half initialized: never operational.
        end(identity, station);
        return false;
      },
    );
    // Shared by every request of the session; an end settles it at once, so
    // an initialization that never ends holds nothing past the session.
    station.ready = Promise.race([initialized, ended]);
    arm(identity, station);
    return station;
  }

  /** Applies the verdict of the request holding `ticket`, unless a newer one, or the session, came after it. */
  function apply(identity: string, station: Station, ticket: number, verdict: Verdict | undefined) {
    if (verdict === undefined) return;
    const current = ticket > station.callbackOrder && ticket >= station.createdOrder;
    if (current) {
      station.callbackOrder = ticket;
      // Fail closed: a refused address disables the callback, until one is accepted.
      station.callback = "url" in verdict ? verdict.url : undefined;
    }
    if ("refused" in verdict) tellRefused(identity, verdict.refused);
  }

  /** Step 4: the verdict on the advertised address; none without `From`. */
  async function validateCallback(
    identity: string,
    from: string | undefined,
  ): Promise<Verdict | undefined> {
    if (from === undefined) return undefined;
    const normalized = normalizeCallback(from, {
      allowInsecureHttp: options.allowInsecureHttp === true,
    });
    if (!normalized.ok) return { refused: normalized.error };
    try {
      return (await acceptCallback(identity, normalized.value)) === true
        ? { url: normalized.value }
        : { refused: "policy" };
    } catch {
      return { refused: "failed" };
    }
  }

  /** `ready`, or false as soon as the client of the request is gone. */
  function readyFor(station: Station, signal: AbortSignal | undefined): Promise<boolean> {
    if (signal === undefined) return station.ready;
    if (signal.aborted) return Promise.resolve(false);
    let onAbort!: () => void;
    const aborted = new Promise<boolean>((resolve) => {
      onAbort = () => resolve(false);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    return Promise.race([station.ready, aborted]).finally(() =>
      signal.removeEventListener("abort", onAbort),
    );
  }

  async function serve(request: SoapHttpRequest): Promise<SoapHttpResponse> {
    if (stopped) return plain(503);
    const gone = () => request.signal?.aborted === true;
    // 1 and 2: HTTP authentication before any XML is read, then the decoding.
    const admitted = await admit(request, {
      authenticate,
      maxBytes,
      role: "csms",
      dialect,
      unauthorized: options.unauthorizedHeaders,
    });
    if (!("message" in admitted)) return admitted;
    const { principal, message, raw } = admitted;
    const relatesTo = message.addressing.messageId;
    // 3. Identity authorization: the principal may act for that station.
    const identity = message.chargeBoxIdentity;
    let authorized = false;
    try {
      authorized = (await authorizeIdentity(principal, identity)) === true;
    } catch {
      authorized = false;
    }
    if (!authorized) return plain(403);
    // A client gone changes nothing: no session, no callback.
    if (gone()) return faultAnswer("Receiver", "Aborted", { relatesTo });
    // 4. The callback address, for the authorized identity only. The ticket
    // orders verdicts, and ties them to the sessions that came after them.
    const ticket = (order += 1);
    const pending = inFlight.get(identity) ?? { count: 0, endedAt: 0 };
    pending.count += 1;
    inFlight.set(identity, pending);
    let station: Station | undefined;
    try {
      const verdict = await validateCallback(identity, message.addressing.from);
      if (stopped) return plain(503);
      if (gone()) return faultAnswer("Receiver", "Aborted", { relatesTo });
      // A session ended while this request was validated is not recreated by it.
      if (pending.endedAt >= ticket && !stations.has(identity)) return plain(503);
      // 5. The session, created or found: atomically, since nothing awaits here.
      station = open(identity, ticket);
      if (station === undefined) return plain(503);
      apply(identity, station, ticket, verdict);
      arm(identity, station);
    } finally {
      pending.count -= 1;
      if (pending.count === 0) inFlight.delete(identity);
    }
    if (!(await readyFor(station, request.signal))) {
      if (gone()) return faultAnswer("Receiver", "Aborted", { relatesTo });
      return faultAnswer("Receiver", "The session could not be initialized", { relatesTo });
    }
    const answer = await station.soap.request(message, request.signal, raw);
    if (stations.get(identity) === station) {
      if (message.action === "BootNotification" && answer.status === 200) {
        station.idleMs = idleAfterBoot(dialect, answer.body, minIdleMs);
      }
      arm(identity, station);
    }
    return {
      status: answer.status,
      headers: { "content-type": answer.contentType },
      body: answer.body,
    };
  }

  return Object.freeze({
    endpoint,
    async handle(request: SoapHttpRequest): Promise<SoapHttpResponse> {
      try {
        return await serve(request);
      } catch {
        return plain(500);
      }
    },
    close(identity?: string) {
      if (identity === undefined) {
        stopped = true;
        for (const [name, station] of stations) end(name, station);
        return;
      }
      const station = stations.get(identity);
      if (station !== undefined) end(identity, station);
    },
    sessions: () => [...stations.keys()],
  });
}

/**
 * 3 × the interval a BootNotification.conf gives, at least `minimum` (ADR 0019,
 * D2): its `interval`, `heartbeatInterval` before OCPP 1.6.
 */
function idleAfterBoot(dialect: SoapDialect, body: string, minimum: number): number {
  const read = decodeSoap(dialect, body, { role: "station" });
  if (!read.ok || read.value.kind !== "response") return minimum;
  const payload = read.value.payload as { interval?: unknown; heartbeatInterval?: unknown };
  const interval = dialect.version === "1.6" ? payload.interval : payload.heartbeatInterval;
  return typeof interval === "number" && Number.isFinite(interval) && interval > 0
    ? Math.max(minimum, 3 * interval * 1000)
    : minimum;
}
