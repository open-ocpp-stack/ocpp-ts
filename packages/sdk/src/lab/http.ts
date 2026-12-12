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
// Lenient: a body that is no UTF-8 is still kept, byte for byte, in `bytes()`.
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

/**
 * A copy that shares no memory with `bytes`, over an `ArrayBuffer` of its own.
 * `slice()` is not one: a Node `Buffer` overrides it to return a view.
 */
const copyOf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

const toBytes = (body: string | Uint8Array) =>
  typeof body === "string" ? utf8.encode(body) : copyOf(body);

/** The UTF-8 length of `text`, a lone surrogate counted as the U+FFFD it encodes to. */
function utf8Length(text: string): number {
  let length = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) length += 1;
    else if (unit < 0x800) length += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        length += 4;
        index += 1;
      } else length += 3;
    } else length += 3;
  }
  return length;
}

/**
 * What a capture counts for an HTTP entry: the UTF-8 bytes of every string it
 * keeps and the bytes of its body. Object overhead is not counted.
 */
const sizeOf = (strings: readonly string[], headers: readonly LabHttpHeader[], body: number) =>
  strings.reduce((sum, value) => sum + utf8Length(value), body) +
  headers.reduce((sum, [name, value]) => sum + utf8Length(name) + utf8Length(value), 0);

/**
 * Bytes appended into one buffer, grown by doubling: what is held is the bytes
 * and one array, however many chunks they came in.
 */
class Accumulator {
  #buffer = new Uint8Array(0);
  #length = 0;
  get length() {
    return this.#length;
  }
  push(chunk: Uint8Array) {
    const needed = this.#length + chunk.length;
    if (needed > this.#buffer.length) {
      const grown = new Uint8Array(Math.max(needed, this.#buffer.length * 2, 1024));
      grown.set(this.#buffer.subarray(0, this.#length));
      this.#buffer = grown;
    }
    this.#buffer.set(chunk, this.#length);
    this.#length = needed;
  }
  take(): Uint8Array<ArrayBuffer> {
    return this.#buffer.slice(0, this.#length);
  }
}

/** The value of the first header named `name`, whatever its case. */
export function labHeader(headers: readonly LabHttpHeader[], name: string): string | undefined {
  const wanted = name.toLowerCase();
  return headers.find(([key]) => key.toLowerCase() === wanted)?.[1];
}

/**
 * The parameters of a media type (RFC 9110 §5.6.6): names lowercased, a
 * quoted-string unquoted with its escapes, so that a `;` inside quotes is part
 * of the value. Reading stops at the first malformed parameter.
 */
function mediaTypeParameters(value: string): Map<string, string> {
  const parameters = new Map<string, string>();
  let index = value.indexOf(";");
  while (index >= 0 && index < value.length) {
    index += 1;
    while (value[index] === " " || value[index] === "\t") index += 1;
    const equals = value.indexOf("=", index);
    if (equals < 0) break;
    const name = value.slice(index, equals).trim().toLowerCase();
    if (name === "" || /[\s";]/.test(name)) break;
    index = equals + 1;
    let parameter = "";
    if (value[index] === '"') {
      index += 1;
      let closed = false;
      while (index < value.length) {
        const character = value[index]!;
        if (character === "\\" && index + 1 < value.length) {
          parameter += value[index + 1];
          index += 2;
        } else if (character === '"') {
          closed = true;
          index += 1;
          break;
        } else {
          parameter += character;
          index += 1;
        }
      }
      if (!closed) break;
      const next = value.indexOf(";", index);
      if (value.slice(index, next < 0 ? value.length : next).trim() !== "") break;
      index = next < 0 ? value.length : next;
    } else {
      const next = value.indexOf(";", index);
      parameter = value.slice(index, next < 0 ? value.length : next).trim();
      index = next < 0 ? value.length : next;
    }
    if (!parameters.has(name)) parameters.set(name, parameter);
    if (index >= value.length) break;
  }
  return parameters;
}

/**
 * The SOAP action of a request, read from the headers only: the `action`
 * parameter of a `Content-Type` (SOAP 1.2, RFC 3902), quoted-string escapes
 * honoured, else a `SOAPAction` header (SOAP 1.1), unquoted. Absent when
 * neither is there, or when the parameters cannot be read up to it; the body is
 * never read.
 */
export function readLabSoapAction(headers: readonly LabHttpHeader[]): string | undefined {
  const type = labHeader(headers, "content-type");
  const action = type === undefined ? undefined : mediaTypeParameters(type).get("action");
  if (action !== undefined) return action;
  const legacy = labHeader(headers, "soapaction")?.trim();
  if (legacy === undefined) return undefined;
  if (legacy.length >= 2 && legacy.startsWith('"') && legacy.endsWith('"')) {
    return legacy.slice(1, -1).replace(/\\(.)/g, "$1");
  }
  return legacy;
}

/** Calls a handler of last resort: its throw and its rejection go nowhere. */
const quietly = (handler: (() => unknown) | undefined) => {
  try {
    const returned: unknown = handler?.();
    if (typeof (returned as PromiseLike<unknown> | undefined)?.then === "function") {
      Promise.resolve(returned).catch(() => {});
    }
  } catch {
    // Nobody is left to tell.
  }
};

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
  text(): string;
  /** A copy of the body, byte for byte. */
  bytes(): Uint8Array;
  /** `clock.now()` when it was handed over. */
  readonly at: number;
}

/** An answer, read whole. */
export interface LabHttpReceived {
  readonly status: number;
  readonly headers: readonly LabHttpHeader[];
  text(): string;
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

/** A body as an entry holds it: the bytes once, a copy each time they are read. */
const body = (bytes: Uint8Array) => ({
  text: () => lenient.decode(bytes),
  bytes: () => copyOf(bytes),
});

/** Cancels a body the Lab will not read, and keeps its rejection to itself. */
const discard = (stream: ReadableStream<Uint8Array> | null | undefined) => {
  try {
    void stream?.cancel().catch(() => {});
  } catch {
    // A locked or foreign stream: nothing more can be done from here.
  }
};

/**
 * Sends one HTTP request as it is given, and reads the answer whole. Expected
 * failures are a `Result`; a malformed option throws a `TypeError` before any
 * I/O. Any status is an answer, a redirect included: nothing is followed. A
 * body the exchange stops reading, for any reason, is cancelled, and an answer
 * that arrives after the exchange ended has its body cancelled on arrival.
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

  const request: LabHttpSent = Object.freeze({
    method,
    url,
    headers: sentHeaders,
    ...body(sentBytes ?? new Uint8Array()),
    at: clock.now(),
  });
  try {
    let response: LabFetchResponse;
    let fetching: Promise<LabFetchResponse>;
    try {
      fetching = fetch(url, {
        method,
        headers: sentHeaders.map(([name, value]) => [name, value]),
        signal: controller.signal,
        redirect: "manual",
        ...(sentBytes === undefined ? {} : { body: copyOf(sentBytes) }),
      });
    } catch (cause) {
      return { ok: false, error: stopped(cause) };
    }
    // One reaction on the abort, settled once: the timer or the signal ends the
    // exchange at once, whether or not the `fetch` honours its signal.
    let removeAbort = () => {};
    const ended = new Promise<"ended">((resolve) => {
      if (controller.signal.aborted) return resolve("ended");
      const onEnd = () => resolve("ended");
      controller.signal.addEventListener("abort", onEnd, { once: true });
      removeAbort = () => controller.signal.removeEventListener("abort", onEnd);
    });
    try {
      const answered = await Promise.race([fetching, ended]);
      if (answered === "ended") {
        // A late answer still holds a connection: release it when it comes.
        fetching.then(
          (late) => discard(late?.body),
          () => {},
        );
        return { ok: false, error: stopped(undefined) };
      }
      response = answered;
    } catch (cause) {
      return { ok: false, error: stopped(cause) };
    } finally {
      removeAbort();
    }
    const status = response.status;
    let receivedHeaders: readonly LabHttpHeader[];
    try {
      receivedHeaders = freezeHeaders(response.headers);
    } catch (cause) {
      discard(response.body);
      return { ok: false, error: { kind: "network", cause } };
    }
    const read = await readBody(response.body, maxBytes, controller.signal);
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

/**
 * Reads `stream` whole into one buffer. On every exit but the end of the
 * stream, the stream is cancelled; on every exit, the reader's lock is
 * released. An abort of `signal` cancels the reader, which settles the read in
 * flight: no reaction is added per chunk.
 */
async function readBody(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array | "too-large" | "ended" | { readonly cause: unknown }> {
  if (stream === null) return new Uint8Array();
  if (signal.aborted) {
    discard(stream);
    return "ended";
  }
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = stream.getReader();
  } catch (cause) {
    return { cause };
  }
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  const whole = new Accumulator();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (signal.aborted) return "ended";
      if (chunk.done) return whole.take();
      const value: unknown = chunk.value;
      if (!(value instanceof Uint8Array)) {
        cancel();
        return { cause: new TypeError("a chunk is no Uint8Array") };
      }
      if (whole.length + value.length > maxBytes) {
        cancel();
        return "too-large";
      }
      whole.push(value);
    }
  } catch (cause) {
    // A timeout or an abort is told by the caller, from its own flags.
    cancel();
    return { cause };
  } finally {
    signal.removeEventListener("abort", cancel);
    try {
      reader.releaseLock();
    } catch {
      // Released already, or the runtime refuses while a read is pending.
    }
  }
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

/** What every entry of a request carries: what its head said. */
interface LabHttpRequestLine extends LabEntry {
  readonly direction: "received";
  readonly method: string;
  readonly url: string;
  readonly headers: readonly LabHttpHeader[];
  /** {@link readLabSoapAction} of the headers. */
  readonly action?: string;
}

/**
 * A request whose head arrived and whose body is still being read: recorded at
 * once, so that a silence cannot pass over a request that started. The entry
 * of the same request that follows, if any, names it in `head`.
 */
export interface LabHttpHeadEntry extends LabHttpRequestLine {
  readonly kind: "head";
}

/** A request, once its body has been read, or once it never will be. */
export interface LabHttpRequestEntry extends LabHttpRequestLine {
  readonly kind: "request";
  /**
   * `complete`: the body was read whole and given to `onRequest`.
   * `too-large`: past `maxRequestBytes`, answered 413 unread.
   * `incomplete`: the body never arrived whole, and nothing was answered.
   */
  readonly state: "complete" | "too-large" | "incomplete";
  /** The sequence of its head entry, when the server recorded one. */
  readonly head?: number;
  /** The body, decoded leniently; empty unless `complete`. */
  text(): string;
  bytes(): Uint8Array;
}

/**
 * The answer handed to the runtime's server, recorded before it is written: a
 * write the runtime then fails is not told apart from one it completed.
 */
export interface LabHttpAnswerEntry extends LabEntry {
  readonly direction: "sent";
  readonly kind: "answer";
  /** The sequence of the request it answers. */
  readonly answers: number;
  readonly status: number;
  readonly headers: readonly LabHttpHeader[];
  text(): string;
  bytes(): Uint8Array;
}

/** A request the server received, or an answer it gave, in the order of the server. */
export type LabHttpEntry = LabHttpHeadEntry | LabHttpRequestEntry | LabHttpAnswerEntry;

/** What the server received: a head, or a request read or refused. */
export type LabHttpReceivedEntry = LabHttpHeadEntry | LabHttpRequestEntry;

/** How a wait on the server ended without a request. */
export type LabHttpWaitFailure = LabWaitEnd<{ readonly kind: "stopped" }>;

export type LabHttpSilenceFailure =
  | { readonly kind: "request"; readonly entry: LabHttpReceivedEntry }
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
   * Answers each complete request. Default: 202 with no body, as a SOAP 1.2
   * one-way exchange. A throw, a rejection, or a value that is no
   * {@link LabHttpAnswer} answers 500 and is given to `onError`.
   */
  readonly onRequest?: (request: LabHttpRequestEntry) => LabHttpAnswer | PromiseLike<LabHttpAnswer>;
  /** An error of `onRequest`. Its own throw or rejection goes nowhere. */
  readonly onError?: (error: unknown, request: LabHttpRequestEntry) => unknown;
  /** Bytes of a request body read before it is answered 413. Default 1,048,576. */
  readonly maxRequestBytes?: number;
  /**
   * `maxCapturedBytes` counts the UTF-8 bytes of the method, the target, the
   * header names and values and the body bytes of every entry.
   */
  readonly limits?: LabCaptureLimits;
  readonly clock?: Clock;
  readonly scheduler?: Scheduler;
}

export interface LabHttpServer {
  /**
   * Records `request`, answers it and records the answer. Runtime neutral:
   * the `fetch`-style servers of Bun and Deno adapt to it in a few lines. The
   * body is copied before anything else reads it.
   */
  handle(request: LabHttpIncoming): Promise<LabHttpOutgoing>;
  /**
   * A Node `http.createServer` listener: records the head as it arrives, then
   * the request once its body is read. Timeouts of a slow or stalled body are
   * the host server's (`requestTimeout`, `headersTimeout`).
   */
  readonly listener: (request: LabNodeRequest, response: LabNodeResponse) => void;
  /** What the server holds, oldest first. */
  captured(): readonly LabHttpEntry[];
  lost(): LabLost;
  /** The first request read or refused that matches, or why the wait could not answer. */
  next(
    options: LabWaitOptions<LabHttpRequestEntry>,
  ): Promise<Result<LabHttpRequestEntry, LabHttpWaitFailure>>;
  /**
   * Succeeds only if nothing was received that matches within the time and the
   * server went on. A head counts: a request that started breaks the silence,
   * whether or not its body ever arrives. `match` reads what a head and a
   * request share, the request line, headers and action.
   */
  expectSilence(
    options: LabWaitOptions<LabHttpReceivedEntry>,
  ): Promise<Result<void, LabHttpSilenceFailure>>;
  /**
   * Ends the waits: every one ends `stopped`. A request that started before is
   * still read, recorded and answered; one that starts after is answered 503
   * without being recorded.
   */
  stop(): void;
}

const isStatus = (status: unknown): status is number =>
  Number.isSafeInteger(status) && (status as number) >= 200 && (status as number) <= 599;

const accepted: LabHttpAnswer = Object.freeze({ status: 202 });
const noHeaders: readonly LabHttpHeader[] = Object.freeze([]);
const empty = new Uint8Array();

type Fields<T extends LabEntry> = Omit<T, "sequence" | "at">;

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

  interface Line {
    readonly method: string;
    readonly url: string;
    readonly headers: readonly LabHttpHeader[];
  }
  const lineOf = (incoming: Line) => {
    const headers = freezeHeaders(incoming.headers);
    const action = readLabSoapAction(headers);
    return {
      direction: "received" as const,
      method: incoming.method,
      url: incoming.url,
      headers,
      ...(action === undefined ? {} : { action }),
    };
  };
  type RequestLine = ReturnType<typeof lineOf>;
  const lineSize = (line: RequestLine, body: number) =>
    sizeOf([line.method, line.url], line.headers, body);

  const recordHead = (line: RequestLine) =>
    capture.record({ kind: "head", ...line } satisfies Fields<LabHttpHeadEntry>, lineSize(line, 0))
      .sequence;

  const recordRequest = (
    line: RequestLine,
    state: LabHttpRequestEntry["state"],
    bytes: Uint8Array,
    head: number | undefined,
  ) =>
    capture.record(
      {
        kind: "request",
        ...line,
        state,
        ...(head === undefined ? {} : { head }),
        ...body(bytes),
      } satisfies Fields<LabHttpRequestEntry>,
      lineSize(line, bytes.length),
    ) as LabHttpRequestEntry;

  const answer = (
    request: LabHttpRequestEntry,
    status: number,
    headers: readonly LabHttpHeader[],
    bytes: Uint8Array,
  ): LabHttpOutgoing => {
    capture.record(
      {
        direction: "sent",
        kind: "answer",
        answers: request.sequence,
        status,
        headers,
        ...body(bytes),
      } satisfies Fields<LabHttpAnswerEntry>,
      sizeOf([], headers, bytes.length),
    );
    return Object.freeze({ status, headers, body: copyOf(bytes) });
  };
  const failed = (error: unknown, request: LabHttpRequestEntry) => {
    quietly(onError && (() => onError(error, request)));
    return answer(request, 500, noHeaders, empty);
  };

  const unavailable = (): LabHttpOutgoing =>
    Object.freeze({ status: 503, headers: noHeaders, body: copyOf(empty) });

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
      given.status,
      freezeHeaders(headers),
      content === undefined ? empty : toBytes(content),
    );
  };

  /** A request whose body is in hand, its head recorded or not. */
  const complete = (line: RequestLine, bytes: Uint8Array, head?: number) => {
    if (bytes.length > maxBytes) {
      return Promise.resolve(
        answer(recordRequest(line, "too-large", empty, head), 413, noHeaders, empty),
      );
    }
    return respond(recordRequest(line, "complete", bytes, head));
  };

  const handle = async (incoming: LabHttpIncoming): Promise<LabHttpOutgoing> => {
    if (
      typeof incoming?.method !== "string" ||
      typeof incoming.url !== "string" ||
      !(incoming.body instanceof Uint8Array) ||
      !isHeaders(incoming.headers)
    ) {
      throw new TypeError("handle needs a LabHttpIncoming");
    }
    if (capture.ended !== undefined) return unavailable();
    // A body past the bound is refused unread: never copied, whatever its size.
    if (incoming.body.length > maxBytes) return complete(lineOf(incoming), incoming.body);
    // Copied first: the caller's buffer may change once this returns, or before.
    return complete(lineOf(incoming), copyOf(incoming.body));
  };

  const listener = (request: LabNodeRequest, response: LabNodeResponse) => {
    const write = (out: LabHttpOutgoing) => {
      try {
        response.writeHead(out.status, out.headers.flat());
        response.end(out.body);
      } catch {
        // The peer is gone, or the runtime refused a header: the capture keeps
        // the answer that was meant, the socket is the runtime's to close.
      }
    };
    if (capture.ended !== undefined) return write(unavailable());
    const raw = request.rawHeaders;
    const headers: [string, string][] = [];
    for (let index = 0; index + 1 < raw.length; index += 2) {
      headers.push([raw[index]!, raw[index + 1]!]);
    }
    const line = lineOf({ method: request.method ?? "", url: request.url ?? "", headers });
    const head = recordHead(line);
    void (async () => {
      // One buffer, copied into: a chunk the runtime reuses changes nothing kept.
      const whole = new Accumulator();
      try {
        for await (const chunk of request) {
          const bytes = typeof chunk === "string" ? utf8.encode(chunk) : chunk;
          if (whole.length + bytes.length > maxBytes) {
            const refused = recordRequest(line, "too-large", empty, head);
            return write(answer(refused, 413, noHeaders, empty));
          }
          whole.push(bytes);
        }
      } catch {
        recordRequest(line, "incomplete", empty, head);
        return;
      }
      write(await complete(line, whole.take(), head));
    })();
  };

  const isRequest = (entry: LabHttpEntry): entry is LabHttpRequestEntry => entry.kind === "request";
  const isReceived = (entry: LabHttpEntry): entry is LabHttpReceivedEntry =>
    entry.direction === "received";

  return Object.freeze({
    handle,
    listener,
    captured: () => capture.held(),
    lost: () => capture.lost(),
    async next(
      options: LabWaitOptions<LabHttpRequestEntry>,
    ): Promise<Result<LabHttpRequestEntry, LabHttpWaitFailure>> {
      const { match } = options;
      const outcome = await capture.next({
        ...options,
        match: (entry) => isRequest(entry) && (match === undefined || match(entry)),
      });
      return outcome.ok ? { ok: true, value: outcome.value as LabHttpRequestEntry } : outcome;
    },
    async expectSilence(
      options: LabWaitOptions<LabHttpReceivedEntry>,
    ): Promise<Result<void, LabHttpSilenceFailure>> {
      const { match } = options;
      const outcome = await capture.silence({
        ...options,
        match: (entry) => isReceived(entry) && (match === undefined || match(entry)),
      });
      if (outcome.ok) return outcome;
      if (outcome.error.kind !== "entry") return { ok: false, error: outcome.error };
      return {
        ok: false,
        error: { kind: "request", entry: outcome.error.entry as LabHttpReceivedEntry },
      };
    },
    stop: () => capture.end({ kind: "stopped" }),
  });
}
