// The CSMS side of OCPP 1.6S (ADR 0019): the five steps of a request, a logical
// session per station identity, the callback address, and the expiry.
import type { Scheduler } from "@open-ocpp-stack/ocpp-ts/rpc";
import { createSoapEndpoint, openLogicalSession } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import type { LogicalEnd } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import { normalizeCallback } from "./callbacks.js";
import type { CallbackPolicy, CallbackRefusal } from "./callbacks.js";
import { createSoapChannel } from "./channel.js";
import type { SoapChannel, SoapFetch } from "./channel.js";
import { decodeSoap } from "./codec.js";

import { admit, faultAnswer, plain } from "./http.js";
import type { SoapHttpRequest, SoapHttpResponse } from "./http.js";
import { dialect } from "./v16.js";

type EndpointOptions<O> = Parameters<typeof createSoapEndpoint<"csms", O & SoapOffers>>[1];
type SoapOffers = Parameters<typeof createSoapEndpoint>[1]["offers"];
type SoapCsmsEndpoint<O> = ReturnType<typeof createSoapEndpoint<"csms", O & SoapOffers>>;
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
   * Called once for each session, when its identity's first request is
   * authorized and before that request reaches it: where its handlers are
   * registered. What it throws is ignored.
   */
  readonly onSession?: (session: SessionOf<SoapCsmsEndpoint<O>>, identity: string) => void;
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
  /** The accepted callback address, and the validation that set it. */
  callback: string | undefined;
  callbackOrder: number;
  idleMs: number;
  cancelIdle: () => void;
  end: LogicalEnd;
}

const timers: Scheduler = {
  schedule(delayMs, task) {
    const timer = setTimeout(task, delayMs);
    return () => clearTimeout(timer);
  },
};

const checkCount = (value: number | undefined, name: string, fallback: number) => {
  const count = value ?? fallback;
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return count;
};

/**
 * Creates a CSMS of OCPP 1.6S. Each request goes through five steps, and is
 * answered at the first that refuses it: authentication, decoding, identity
 * authorization, the callback address, then the session of its identity.
 *
 * @throws TypeError when a required function is missing or a bound malformed,
 * and what `createCsms` throws for the endpoint options.
 */
export function createSoapCsms<const O extends SoapOffers>(
  options: SoapCsmsOptions<O>,
): SoapCsms<SoapCsmsEndpoint<O>> {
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
  const scheduler = options.scheduler ?? timers;
  const fetchFn: SoapFetch =
    options.fetch ?? ((url, init) => globalThis.fetch(url, init) as ReturnType<SoapFetch>);
  const endpoint = createSoapEndpoint("csms", options);
  const stations = new Map<string, Station>();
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
    station.cancelIdle();
    station.soap.close();
  }

  function open(identity: string): Station | undefined {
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
      ...(options.notTransmitted && { notTransmitted: options.notTransmitted }),
    });
    station = {
      soap: channel,
      callback: undefined,
      callbackOrder: 0,
      idleMs: minIdleMs,
      cancelIdle: () => {},
      end: "closed",
    };
    // Registered before the session opens: its handlers may answer at once.
    stations.set(identity, station);
    const { session } = openLogicalSession(endpoint, "csms", {
      identity,
      channel: channel.channel,
      initiator: () => "local",
      reason: () => station.end,
    });
    try {
      options.onSession?.(session, identity);
    } catch {
      // The application's: the session goes on.
    }
    arm(identity, station);
    return station;
  }

  /** Step 4: the verdict on the advertised address, applied in validation order. */
  async function validateCallback(identity: string, from: string | undefined) {
    if (from === undefined) return undefined;
    const taken = (order += 1);
    const normalized = normalizeCallback(from, {
      allowInsecureHttp: options.allowInsecureHttp === true,
    });
    if (!normalized.ok) return { taken, refused: normalized.error } as const;
    let accepted: boolean;
    try {
      accepted = (await acceptCallback(identity, normalized.value)) === true;
    } catch {
      return { taken, refused: "failed" } as const;
    }
    return accepted
      ? ({ taken, url: normalized.value } as const)
      : ({ taken, refused: "policy" } as const);
  }

  async function serve(request: SoapHttpRequest): Promise<SoapHttpResponse> {
    if (stopped) return plain(503);
    // 1 and 2: HTTP authentication before any XML is read, then the decoding.
    const admitted = await admit(request, { authenticate, maxBytes, role: "csms" });
    if (!("message" in admitted)) return admitted;
    const { principal, message } = admitted;
    const relatesTo = message.addressing.messageId;
    // 3. Identity authorization: the principal may act for that station.
    const identity = message.chargeBoxIdentity;
    let authorized = false;
    try {
      authorized = (await authorizeIdentity(principal, identity)) === true;
    } catch {
      authorized = false;
    }
    if (!authorized) {
      return faultAnswer("Sender", "Not authorized for this identity", { relatesTo });
    }
    // 4. The callback address, for the authorized identity only.
    const verdict = await validateCallback(identity, message.addressing.from);
    if (stopped) return plain(503);
    // 5. The session, created or found: atomically, since nothing awaits here.
    const station = open(identity);
    if (station === undefined) return faultAnswer("Receiver", "Too many sessions", { relatesTo });
    if (verdict !== undefined && verdict.taken > station.callbackOrder) {
      station.callbackOrder = verdict.taken;
      // Replaced at once, or refused and the old address kept.
      if ("url" in verdict) station.callback = verdict.url;
      else tellRefused(identity, verdict.refused);
    } else if (verdict !== undefined && "refused" in verdict) {
      tellRefused(identity, verdict.refused);
    }
    arm(identity, station);
    const answer = await station.soap.request(message, request.signal);
    if (stations.get(identity) === station) {
      if (message.action === "BootNotification" && answer.status === 200) {
        station.idleMs = idleAfterBoot(answer.body, minIdleMs);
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

/** 3 × the interval a BootNotification.conf gives, at least `minimum` (ADR 0019, D2). */
function idleAfterBoot(body: string, minimum: number): number {
  const read = decodeSoap(dialect, body, { role: "station" });
  if (!read.ok || read.value.kind !== "response") return minimum;
  const interval = (read.value.payload as { interval?: unknown }).interval;
  return typeof interval === "number" && Number.isFinite(interval) && interval > 0
    ? Math.max(minimum, 3 * interval * 1000)
    : minimum;
}
