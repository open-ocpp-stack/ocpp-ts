// The HTTP side of the Lab (#32): raw requests and answers, for OCPP-S tests
// that must send what a conforming SOAP endpoint never would. Nothing here
// parses XML, builds an envelope or reads one: a body is bytes, and the SOAP
// action is read from the headers only (docs/lab.md, "HTTP").
import type { Result } from "../model/index.js";
import { systemClock, systemScheduler } from "../rpc/ports.js";
import type { Clock, Scheduler } from "../rpc/ports.js";
import { createCapture } from "./capture.js";
import type { LabCaptureLimits, LabEntry, LabLost, LabWaitEnd, LabWaitOptions } from "./capture.js";

/** A header as given or received: name and value, in order, repeats kept. */
export type LabHttpHeader = readonly [name: string, value: string];

/** The content type `sendLabHttp` gives when none is chosen: SOAP 1.2 (RFC 3902). */
export const LAB_SOAP_CONTENT_TYPE = "application/soap+xml; charset=utf-8";

const DEFAULT_MAX_BODY_BYTES = 1_048_576;
const DEFAULT_TIMEOUT_MS = 30_000;

const utf8 = new TextEncoder();
// Lenient: a body that is no UTF-8 is still kept, byte for byte, in `bytes`.
const lenient = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true });

const positive = (name: string, value: number) => {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return value;
};

const isHeaders = (headers: unknown): headers is readonly LabHttpHeader[] =>
  Array.isArray(headers) &&
  headers.every(
    (header) =>
      Array.isArray(header) &&
      header.length === 2 &&
      typeof header[0] === "string" &&
      typeof header[1] === "string",
  );

const freezeHeaders = (headers: Iterable<readonly [string, string]>) =>
  Object.freeze(Array.from(headers, ([name, value]) => Object.freeze([name, value] as const)));

const toBytes = (body: string | Uint8Array) =>
  typeof body === "string" ? utf8.encode(body) : new Uint8Array(body);

const headersSize = (headers: readonly LabHttpHeader[]) =>
  headers.reduce((sum, [name, value]) => sum + name.length + value.length, 0);

/** The value of the first header named `name`, whatever its case. */
export function labHeader(headers: readonly LabHttpHeader[], name: string): string | undefined {
  const wanted = name.toLowerCase();
  return headers.find(([key]) => key.toLowerCase() === wanted)?.[1];
}

/**
 * The SOAP action of a request, read leniently and from the headers only: the
 * `action` parameter of a `Content-Type` (SOAP 1.2, RFC 3902), else a
 * `SOAPAction` header (SOAP 1.1), unquoted. Absent when neither is there; the
 * body is never read.
 */
export function readLabSoapAction(headers: readonly LabHttpHeader[]): string | undefined {
  const type = labHeader(headers, "content-type");
  for (const parameter of type?.split(";").slice(1) ?? []) {
    const equals = parameter.indexOf("=");
    if (equals < 0 || parameter.slice(0, equals).trim().toLowerCase() !== "action") continue;
    return unquote(parameter.slice(equals + 1).trim());
  }
  const legacy = labHeader(headers, "soapaction");
  return legacy === undefined ? undefined : unquote(legacy.trim());
}

const unquote = (value: string) =>
  value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;

// ---------------------------------------------------------------------------
// The client: one request to an endpoint under test.

/** What `sendLabHttp` hands its `fetch`: the subset of `RequestInit` it sets. */
export interface LabFetchInit {
  readonly method: string;
  /** In the order given, repeats kept: the `fetch` decides what it lets through. */
  readonly headers: [string, string][];
  /** Its own copy, over an `ArrayBuffer`, as `BodyInit` requires. */
  readonly body?: Uint8Array<ArrayBuffer>;
  readonly signal: AbortSignal;
  /** A redirect is an answer the test reads, never one followed. */
  readonly redirect: "manual";
}

/** The subset of a `fetch` `Response` the Lab reads. */
export interface LabFetchResponse {
  readonly status: number;
  /** A WHATWG `Headers` joins repeats of a name with `", "`, except `Set-Cookie`. */
  readonly headers: Iterable<readonly [string, string]>;
  readonly body: ReadableStream<Uint8Array> | null;
}

/** A `fetch`, structurally: the global one of Node, Bun, Deno or a browser fits. */
export type LabFetch = (url: string, init: LabFetchInit) => Promise<LabFetchResponse>;

export interface SendLabHttpOptions {
  /** The whole URL: the Lab neither builds nor checks it. */
  readonly url: string;
  /** Default `POST`. Any token: the `fetch` decides which it sends. */
  readonly method?: string;
  /**
   * Given to the `fetch` as they are, after the content type. A browser, and
   * some runtimes, drop or refuse the names their `fetch` forbids.
   */
  readonly headers?: readonly LabHttpHeader[];
  /** A string is sent as UTF-8; bytes as they are, UTF-8 or not. Default: none. */
  readonly body?: string | Uint8Array;
  /**
   * The `Content-Type` header, sent first. Default {@link LAB_SOAP_CONTENT_TYPE};
   * `null` sends none, for a test that gives its own in `headers` or none at all.
   */
  readonly contentType?: string | null;
  /** Default: the global `fetch`; a `TypeError` when there is none. */
  readonly fetch?: LabFetch;
  /** Bounds the whole exchange, the answer's body included. Default 30,000. */
  readonly timeoutMs?: number;
  /** Bytes of the answer's body read before the exchange fails. Default 1,048,576. */
  readonly maxResponseBytes?: number;
  readonly clock?: Clock;
  readonly scheduler?: Scheduler;
  readonly signal?: AbortSignal;
}

/** A request as it was handed to the `fetch`. */
export interface LabHttpSent {
  readonly method: string;
  readonly url: string;
  readonly headers: readonly LabHttpHeader[];
  /** The body, decoded leniently: a byte that is no UTF-8 reads as U+FFFD. */
  readonly text: string;
  /** A copy of the body, byte for byte. */
  bytes(): Uint8Array;
  /** `clock.now()` when it was handed over. */
  readonly at: number;
}

/** An answer, read whole. */
export interface LabHttpReceived {
  readonly status: number;
  readonly headers: readonly LabHttpHeader[];
  readonly text: string;
  bytes(): Uint8Array;
  /** `clock.now()` once its body was read. */
  readonly at: number;
}

export interface LabHttpExchange {
  readonly request: LabHttpSent;
  readonly response: LabHttpReceived;
}

/** An exchange the Lab could not complete. */
export type LabHttpFailure =
  /** No whole answer within `timeoutMs`. */
  | { readonly kind: "timeout" }
  /** `signal` aborted before a whole answer. */
  | { readonly kind: "aborted" }
  /** The `fetch` rejected, or the body could not be read: `cause` says why. */
  | { readonly kind: "network"; readonly cause: unknown }
  /**
   * The body went past `maxResponseBytes`: what was read is not returned, since
   * part of a body read as the whole would answer wrong.
   */
  | {
      readonly kind: "response-too-large";
      readonly status: number;
      readonly headers: readonly LabHttpHeader[];
    };

const body = (bytes: Uint8Array) => {
  const text = lenient.decode(bytes);
  return { text, bytes: () => bytes.slice() };
};

/**
 * Sends one HTTP request as it is given, and reads the answer whole. Expected
 * failures are a `Result`; a malformed option throws a `TypeError` before any
 * I/O. Any status is an answer, a redirect included: nothing is followed.
 */
export async function sendLabHttp(
  options: SendLabHttpOptions,
): Promise<Result<LabHttpExchange, LabHttpFailure>> {
  const {
    url,
    method = "POST",
    headers = [],
    clock = systemClock,
    scheduler = systemScheduler,
    signal,
  } = options;
  if (typeof url !== "string") throw new TypeError("url must be a string");
  if (typeof method !== "string" || method === "") {
    throw new TypeError("method must be a non-empty string");
  }
  if (!isHeaders(headers)) throw new TypeError("headers must be [name, value] string pairs");
  const contentType =
    options.contentType === undefined ? LAB_SOAP_CONTENT_TYPE : options.contentType;
  if (contentType !== null && typeof contentType !== "string") {
    throw new TypeError("contentType must be a string or null");
  }
  if (
    options.body !== undefined &&
    typeof options.body !== "string" &&
    !(options.body instanceof Uint8Array)
  ) {
    throw new TypeError("body must be a string or a Uint8Array");
  }
  const fetch = options.fetch ?? (globalThis as { fetch?: LabFetch }).fetch;
  if (typeof fetch !== "function") throw new TypeError("fetch must be a function");
  const timeoutMs = positive("timeoutMs", options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const maxBytes = positive("maxResponseBytes", options.maxResponseBytes ?? DEFAULT_MAX_BODY_BYTES);

  const sentHeaders = freezeHeaders(
    contentType === null ? headers : [["Content-Type", contentType] as const, ...headers],
  );
  const sentBytes = options.body === undefined ? undefined : toBytes(options.body);
  if (signal?.aborted) return { ok: false, error: { kind: "aborted" } };

  const controller = new AbortController();
  let timedOut = false;
  const cancelTimer = scheduler.schedule(timeoutMs, () => {
    timedOut = true;
    controller.abort();
  });
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const stopped = (cause: unknown): LabHttpFailure =>
    timedOut
      ? { kind: "timeout" }
      : signal?.aborted
        ? { kind: "aborted" }
        : { kind: "network", cause };
  // A timer or an abort ends the exchange at once, whether or not the `fetch`
  // honours the signal it was given.
  const ended = new Promise<"ended">((resolve) => {
    if (controller.signal.aborted) resolve("ended");
    controller.signal.addEventListener("abort", () => resolve("ended"), { once: true });
  });

  const request: LabHttpSent = Object.freeze({
    method,
    url,
    headers: sentHeaders,
    ...body(sentBytes ?? new Uint8Array()),
    at: clock.now(),
  });
  try {
    let response: LabFetchResponse;
    try {
      const init: LabFetchInit = {
        method,
        headers: sentHeaders.map(([name, value]) => [name, value]),
        signal: controller.signal,
        redirect: "manual",
        ...(sentBytes === undefined ? {} : { body: sentBytes.slice() }),
      };
      const answered = await Promise.race([fetch(url, init), ended]);
      if (answered === "ended") return { ok: false, error: stopped(undefined) };
      response = answered;
    } catch (cause) {
      return { ok: false, error: stopped(cause) };
    }
    const status = response.status;
    let receivedHeaders: readonly LabHttpHeader[];
    try {
      receivedHeaders = freezeHeaders(response.headers);
    } catch (cause) {
      return { ok: false, error: { kind: "network", cause } };
    }
    const read = await readBody(response, maxBytes, ended);
    if (read === "ended") return { ok: false, error: stopped(undefined) };
    if (read === "too-large") {
      return {
        ok: false,
        error: { kind: "response-too-large", status, headers: receivedHeaders },
      };
    }
    if (!(read instanceof Uint8Array)) {
      return { ok: false, error: stopped(read.cause) };
    }
    const received: LabHttpReceived = Object.freeze({
      status,
      headers: receivedHeaders,
      ...body(read),
      at: clock.now(),
    });
    return { ok: true, value: Object.freeze({ request, response: received }) };
  } finally {
    cancelTimer();
    signal?.removeEventListener("abort", onAbort);
  }
}

async function readBody(
  response: LabFetchResponse,
  maxBytes: number,
  ended: Promise<"ended">,
): Promise<Uint8Array | "too-large" | "ended" | { readonly cause: unknown }> {
  if (response.body === null) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let length = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = response.body.getReader();
  } catch (cause) {
    return { cause };
  }
  const cancel = () => void reader.cancel().catch(() => {});
  try {
    for (;;) {
      const chunk = await Promise.race([reader.read(), ended]);
      if (chunk === "ended") {
        cancel();
        return "ended";
      }
      if (chunk.done) break;
      const value = chunk.value;
      if (!(value instanceof Uint8Array))
        return { cause: new TypeError("a chunk is no Uint8Array") };
      length += value.length;
      if (length > maxBytes) {
        cancel();
        return "too-large";
      }
      chunks.push(value);
    }
  } catch (cause) {
    return { cause };
  }
  const whole = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    whole.set(chunk, offset);
    offset += chunk.length;
  }
  return whole;
}

// ---------------------------------------------------------------------------
// The server: an endpoint that records what it is sent and answers as told.

/** A request, as a runtime's server handed it over. */
export interface LabHttpIncoming {
  readonly method: string;
  /** The request target as received: a path and query, usually. */
  readonly url: string;
  readonly headers: readonly LabHttpHeader[];
  readonly body: Uint8Array;
}

/** What to answer a request. */
export interface LabHttpAnswer {
  /** From 200 to 599. */
  readonly status: number;
  readonly headers?: readonly LabHttpHeader[];
  /** A string is sent as UTF-8. Default: none. */
  readonly body?: string | Uint8Array;
}

/** An answer as the runtime's server is to write it. */
export interface LabHttpOutgoing {
  readonly status: number;
  readonly headers: readonly LabHttpHeader[];
  readonly body: Uint8Array;
}

/** A request the server received, or an answer it gave, in the order of the server. */
export type LabHttpEntry = LabHttpRequestEntry | LabHttpAnswerEntry;

export interface LabHttpRequestEntry extends LabEntry {
  readonly direction: "received";
  readonly method: string;
  readonly url: string;
  readonly headers: readonly LabHttpHeader[];
  /** The body, decoded leniently; empty when `refused` is set. */
  readonly text: string;
  bytes(): Uint8Array;
  /** {@link readLabSoapAction} of the headers. */
  readonly action?: string;
  /**
   * Set when the request was not given to `onRequest`: its body went past
   * `maxRequestBytes` (answered 413), or never arrived whole (no answer).
   */
  readonly refused?: "too-large" | "incomplete";
}

export interface LabHttpAnswerEntry extends LabEntry {
  readonly direction: "sent";
  /** The sequence of the request it answers. */
  readonly answers: number;
  readonly status: number;
  readonly headers: readonly LabHttpHeader[];
  readonly text: string;
  bytes(): Uint8Array;
}

/** How a wait on the server ended without a request. */
export type LabHttpWaitFailure = LabWaitEnd<{ readonly kind: "stopped" }>;

export type LabHttpSilenceFailure =
  | { readonly kind: "request"; readonly request: LabHttpRequestEntry }
  | LabHttpWaitFailure;

/** The subset of a Node `IncomingMessage` the listener reads. */
export interface LabNodeRequest extends AsyncIterable<Uint8Array | string> {
  readonly method?: string | undefined;
  readonly url?: string | undefined;
  /** Names and values alternating, as received. */
  readonly rawHeaders: readonly string[];
}

/** The subset of a Node `ServerResponse` the listener writes. */
export interface LabNodeResponse {
  writeHead(status: number, headers: string[]): unknown;
  end(body?: Uint8Array): unknown;
}

export interface LabHttpServerOptions {
  /**
   * Answers each request. Default: 202 with no body, as a SOAP 1.2 one-way
   * exchange. A throw, a rejection, or a value that is no {@link LabHttpAnswer}
   * answers 500 and is given to `onError`.
   */
  readonly onRequest?: (request: LabHttpRequestEntry) => LabHttpAnswer | PromiseLike<LabHttpAnswer>;
  readonly onError?: (error: unknown, request: LabHttpRequestEntry) => void;
  /** Bytes of a request body read before it is answered 413. Default 1,048,576. */
  readonly maxRequestBytes?: number;
  readonly limits?: LabCaptureLimits;
  readonly clock?: Clock;
  readonly scheduler?: Scheduler;
}

export interface LabHttpServer {
  /**
   * Records `request`, answers it and records the answer. Runtime neutral:
   * the `fetch`-style servers of Bun and Deno adapt to it in a few lines.
   */
  handle(request: LabHttpIncoming): Promise<LabHttpOutgoing>;
  /** A Node `http.createServer` listener over {@link handle}. */
  readonly listener: (request: LabNodeRequest, response: LabNodeResponse) => void;
  /** What the server holds, oldest first. */
  captured(): readonly LabHttpEntry[];
  lost(): LabLost;
  /** The first request that matches, or why the wait could not answer. */
  next(
    options: LabWaitOptions<LabHttpRequestEntry>,
  ): Promise<Result<LabHttpRequestEntry, LabHttpWaitFailure>>;
  /** Succeeds only if no request matched within the time and the server went on. */
  expectSilence(
    options: LabWaitOptions<LabHttpRequestEntry>,
  ): Promise<Result<void, LabHttpSilenceFailure>>;
  /**
   * Ends the capture: every wait ends `stopped`, and later requests are
   * answered 503 without being recorded.
   */
  stop(): void;
}

const isStatus = (status: unknown): status is number =>
  Number.isSafeInteger(status) && (status as number) >= 200 && (status as number) <= 599;

const accepted: LabHttpAnswer = Object.freeze({ status: 202 });

/**
 * An HTTP endpoint for the Lab, bound to no socket: give its `listener` to a
 * Node server, or call `handle` from another runtime's. A malformed option
 * throws a `TypeError`.
 */
export function createLabHttpServer(options: LabHttpServerOptions = {}): LabHttpServer {
  const { onRequest, onError, clock = systemClock, scheduler = systemScheduler } = options;
  if (onRequest !== undefined && typeof onRequest !== "function") {
    throw new TypeError("onRequest must be a function");
  }
  if (onError !== undefined && typeof onError !== "function") {
    throw new TypeError("onError must be a function");
  }
  const maxBytes = positive("maxRequestBytes", options.maxRequestBytes ?? DEFAULT_MAX_BODY_BYTES);
  const capture = createCapture<LabHttpEntry, { readonly kind: "stopped" }>(
    { clock, scheduler },
    options.limits,
  );

  const empty = new Uint8Array();
  const outgoing = (status: number, headers: readonly LabHttpHeader[], bytes: Uint8Array) =>
    Object.freeze({ status, headers, body: bytes });
  const answer = (request: LabHttpRequestEntry, out: LabHttpOutgoing) => {
    capture.record(
      {
        direction: "sent",
        answers: request.sequence,
        status: out.status,
        headers: out.headers,
        ...body(out.body),
      } as Omit<LabHttpAnswerEntry, "sequence" | "at">,
      out.body.length + headersSize(out.headers),
    );
    return { ...out, body: out.body.slice() };
  };
  const failed = (error: unknown, request: LabHttpRequestEntry) => {
    try {
      onError?.(error, request);
    } catch {
      // The handler of last resort has nobody left to tell.
    }
    return answer(request, outgoing(500, freezeHeaders([]), empty));
  };

  const receive = (
    incoming: Omit<LabHttpIncoming, "body">,
    bytes: Uint8Array,
    refused?: "too-large" | "incomplete",
  ) => {
    const headers = freezeHeaders(incoming.headers);
    const action = readLabSoapAction(headers);
    return capture.record(
      {
        direction: "received",
        method: incoming.method,
        url: incoming.url,
        headers,
        ...body(bytes),
        ...(action === undefined ? {} : { action }),
        ...(refused === undefined ? {} : { refused }),
      } as Omit<LabHttpRequestEntry, "sequence" | "at">,
      bytes.length + headersSize(headers),
    ) as LabHttpRequestEntry;
  };

  const unavailable = () => outgoing(503, freezeHeaders([]), empty);
  const tooLarge = (incoming: Omit<LabHttpIncoming, "body">) =>
    answer(receive(incoming, empty, "too-large"), outgoing(413, freezeHeaders([]), empty));

  const respond = async (request: LabHttpRequestEntry): Promise<LabHttpOutgoing> => {
    let given: LabHttpAnswer;
    try {
      given = await (onRequest ?? (() => accepted))(request);
    } catch (error) {
      return failed(error, request);
    }
    const headers = given?.headers ?? [];
    const content = given?.body;
    if (
      !isStatus(given?.status) ||
      !isHeaders(headers) ||
      (content !== undefined && typeof content !== "string" && !(content instanceof Uint8Array))
    ) {
      return failed(new TypeError("onRequest must answer a LabHttpAnswer"), request);
    }
    return answer(
      request,
      outgoing(
        given.status,
        freezeHeaders(headers),
        content === undefined ? empty : toBytes(content),
      ),
    );
  };

  const handle = async (incoming: LabHttpIncoming): Promise<LabHttpOutgoing> => {
    if (capture.ended !== undefined) return unavailable();
    if (!(incoming.body instanceof Uint8Array) || !isHeaders(incoming.headers)) {
      throw new TypeError("handle needs a LabHttpIncoming");
    }
    if (incoming.body.length > maxBytes) return tooLarge(incoming);
    return respond(receive(incoming, incoming.body.slice()));
  };

  const listener = (request: LabNodeRequest, response: LabNodeResponse) => {
    const headers: [string, string][] = [];
    for (let index = 0; index + 1 < request.rawHeaders.length; index += 2) {
      headers.push([request.rawHeaders[index]!, request.rawHeaders[index + 1]!]);
    }
    const incoming = { method: request.method ?? "", url: request.url ?? "", headers };
    const write = (out: LabHttpOutgoing) => {
      try {
        response.writeHead(out.status, out.headers.flat());
        response.end(out.body);
      } catch {
        // The peer is gone, or the runtime refused a header: the capture keeps
        // the answer that was meant, the socket is the runtime's to close.
      }
    };
    void (async () => {
      if (capture.ended !== undefined) return write(unavailable());
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for await (const chunk of request) {
          const bytes = typeof chunk === "string" ? utf8.encode(chunk) : chunk;
          length += bytes.length;
          if (length > maxBytes) return write(tooLarge(incoming));
          chunks.push(bytes);
        }
      } catch {
        // Recorded, so that a silence cannot pass over a request that came.
        if (capture.ended === undefined) receive(incoming, empty, "incomplete");
        return;
      }
      const whole = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        whole.set(chunk, offset);
        offset += chunk.length;
      }
      write(await handle({ ...incoming, body: whole }));
    })();
  };

  const isRequest = (entry: LabHttpEntry): entry is LabHttpRequestEntry =>
    entry.direction === "received";
  const only = (options: LabWaitOptions<LabHttpRequestEntry>): LabWaitOptions<LabHttpEntry> => {
    const { match } = options;
    return {
      ...options,
      match: (entry) => isRequest(entry) && (match === undefined || match(entry)),
    };
  };

  return Object.freeze({
    handle,
    listener,
    captured: () => capture.held(),
    lost: () => capture.lost(),
    async next(options: LabWaitOptions<LabHttpRequestEntry>) {
      const outcome = await capture.next(only(options));
      return outcome.ok
        ? { ok: true as const, value: outcome.value as LabHttpRequestEntry }
        : outcome;
    },
    async expectSilence(
      options: LabWaitOptions<LabHttpRequestEntry>,
    ): Promise<Result<void, LabHttpSilenceFailure>> {
      const outcome = await capture.silence(only(options));
      if (outcome.ok || outcome.error.kind !== "entry") return outcome as Result<void, never>;
      return {
        ok: false,
        error: { kind: "request", request: outcome.error.entry as LabHttpRequestEntry },
      };
    },
    stop: () => capture.end({ kind: "stopped" }),
  });
}
