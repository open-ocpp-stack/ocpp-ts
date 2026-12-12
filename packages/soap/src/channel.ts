// The channel of one OCPP-S logical session (ADR 0019): the RPC engine's messages
// as SOAP envelopes, each CALL on an HTTP exchange of its own, each reply on the
// exchange of its request.
import type { Result, Role } from "@open-ocpp-stack/ocpp-ts/model";
import { NotTransmittedError } from "@open-ocpp-stack/ocpp-ts/rpc";
import type {
  Channel,
  ChannelListener,
  EncodedMessage,
  InboundMessage,
  MessageHead,
  OutboundMessage,
} from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import {
  WSA_ANONYMOUS,
  WSA_FAULT_ACTION,
  WSA_NAMESPACE,
  decodeSoap,
  encodeSoapFault,
  encodeSoapRequest,
  encodeSoapResponse,
  soapContentType,
} from "./codec.js";
import type { SoapFaultCode, SoapLimits, SoapMessage, SoapQName } from "./codec.js";
import type { SoapDialect } from "./dialect.js";

/** What the channel hands the injected `fetch`: redirects are never followed. */
export interface SoapFetchInit {
  readonly method: "POST";
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly signal: AbortSignal;
  readonly redirect: "manual";
}

/** What the channel reads of a `fetch` response: a WHATWG `Response` is one. */
export interface SoapFetchResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  readonly body?: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
}

/**
 * An HTTP client, as `globalThis.fetch`: its TLS, client certificates, proxies
 * and the destination it connects to are its own (ADR 0019, D3 and D4). A
 * rejection with a `NotTransmittedError` proves that no part of the request left.
 */
export type SoapFetch = (url: string, init: SoapFetchInit) => Promise<SoapFetchResponse>;

/** Where the CALLs of this side go, and the credentials for that address alone. */
export interface SoapDestination {
  readonly url: string;
  /** Sent with every CALL to `url`; the channel's own headers take precedence. */
  readonly headers?: Readonly<Record<string, string>>;
}

export interface SoapChannelOptions {
  readonly dialect: SoapDialect<"1.6">;
  /** The role of this side. */
  readonly role: Role;
  /** The station of the session: `chargeBoxIdentity` of every request. */
  readonly identity: string;
  readonly fetch: SoapFetch;
  /**
   * Read when a CALL is encoded and again when it is written: where it goes.
   * Undefined when no address is accepted (`no-callback`): the CALL fails as
   * `transport`, never sent.
   */
  readonly destination: () => SoapDestination | undefined;
  /** The address of this side's own service, sent as `From`: a station's. */
  readonly from?: string;
  /** Bounds of a response read; `maxBytes` also bounds the body before it is parsed. */
  readonly limits?: SoapLimits;
}

/** The HTTP answer to a request (SOAP 1.2 Part 2 §7.5.2.2, table 20). */
interface SoapAnswer {
  readonly status: 200 | 400 | 500;
  readonly contentType: string;
  readonly body: string;
}

type SoapRequest = Extract<SoapMessage, { kind: "request" }>;

export interface SoapChannel {
  /** What the transport hands `openLogicalSession`. */
  readonly channel: Channel;
  /**
   * Takes a request that was authenticated, decoded and authorized for this
   * session's identity, and resolves with the HTTP answer the engine gives it.
   * Never rejects. Aborted, the request is forgotten: its reply, if any, is not
   * written, and the answer is a Receiver Fault nobody reads.
   */
  request(message: SoapRequest, signal?: AbortSignal): Promise<SoapAnswer>;
  /**
   * Ends the session's channel: every CALL's exchange is aborted, every request
   * waiting for its reply is answered with a Receiver Fault, then the engine is
   * told. Idempotent.
   */
  close(cause?: unknown): void;
  /** The HTTP exchanges in progress, in both directions. */
  readonly busy: number;
}

/**
 * OCPP-J codes that blame the sender, mapped to `Sender` (ADR 0019): those of a
 * malformed message and of each payload constraint (J16 §4.2.3), 1.6 spelling
 * `OccurenceConstraintViolation` included. The others go to `Receiver`.
 */
const SENDER_CODES: ReadonlySet<string> = new Set([
  "FormationViolation",
  "ProtocolError",
  "TypeConstraintViolation",
  "PropertyConstraintViolation",
  "OccurenceConstraintViolation",
]);

const wsaCode = (local: string): SoapQName => ({ namespace: WSA_NAMESPACE, local });

/** WS-Addressing 1.0 SOAP Binding §6.4.1, Invalid Addressing Header. */
const INVALID_ADDRESSING = wsaCode("InvalidAddressingHeader");

/**
 * Connection failures that leave before any byte of the request: the peer
 * cannot have it. An allowlist: any other failure leaves the outcome unknown.
 */
const UNSENT_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

const DEFAULT_MAX_BYTES = 262_144;
/** CALLs encoded and not yet written that the channel remembers (implementation policy). */
const MAX_ENCODED = 256;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The WS-Addressing `MessageID` of a CALL: an absolute IRI (WS-Addressing 1.0
 * Core §3.2), `urn:uuid:` for a UUID.
 */
export function soapMessageId(messageId: string): string {
  return UUID.test(messageId)
    ? `urn:uuid:${messageId.toLowerCase()}`
    : `urn:ocpp-ts:id:${encodeURIComponent(messageId)}`;
}

const peerOf = (role: Role): Role => (role === "station" ? "csms" : "station");

function codeOf(cause: unknown): unknown {
  if (typeof cause !== "object" || cause === null) return undefined;
  const { code, cause: inner } = cause as { code?: unknown; cause?: unknown };
  return code ?? codeOf(inner);
}

/** What a failed `fetch` means for its CALL. */
function lostCause(cause: unknown): unknown {
  if (cause instanceof NotTransmittedError) return cause;
  const code = codeOf(cause);
  return typeof code === "string" && UNSENT_CODES.has(code)
    ? new NotTransmittedError("The request did not leave", { cause })
    : cause;
}

/** The parameters of a media type (RFC 9110 §5.6.6), keys in lower case; undefined if malformed. */
export function parseMediaType(
  header: string,
): { readonly type: string; readonly parameters: ReadonlyMap<string, string> } | undefined {
  const token = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+/;
  let rest = header.trim();
  const type = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+\/[!#$%&'*+.^_`|~0-9A-Za-z-]+/.exec(rest)?.[0];
  if (type === undefined) return undefined;
  rest = rest.slice(type.length);
  const parameters = new Map<string, string>();
  for (;;) {
    rest = rest.replace(/^[ \t]*/, "");
    if (rest === "") return { type: type.toLowerCase(), parameters };
    if (!rest.startsWith(";")) return undefined;
    rest = rest.slice(1).replace(/^[ \t]*/, "");
    if (rest === "") return { type: type.toLowerCase(), parameters };
    const name = token.exec(rest)?.[0];
    if (name === undefined || rest[name.length] !== "=") return undefined;
    rest = rest.slice(name.length + 1);
    let value: string;
    if (rest.startsWith('"')) {
      const quoted = /^"((?:[^"\\]|\\.)*)"/.exec(rest);
      if (quoted === null) return undefined;
      value = quoted[1]!.replace(/\\(.)/g, "$1");
      rest = rest.slice(quoted[0].length);
    } else {
      const bare = token.exec(rest)?.[0];
      if (bare === undefined) return undefined;
      value = bare;
      rest = rest.slice(bare.length);
    }
    const key = name.toLowerCase();
    // A parameter given twice is ambiguous.
    if (parameters.has(key)) return undefined;
    parameters.set(key, value);
  }
}

/**
 * Why a `Content-Type` does not carry a SOAP 1.2 message of `action`, or
 * undefined when it does (RFC 3902): `application/soap+xml`, UTF-8 if a charset
 * is given, and an `action` parameter, when there is one, equal to the
 * WS-Addressing `Action`.
 */
export function checkSoapContentType(header: string | null, action: string): string | undefined {
  const parsed = header === null ? undefined : parseMediaType(header);
  if (parsed?.type !== "application/soap+xml") return "The body is not application/soap+xml";
  const charset = parsed.parameters.get("charset");
  if (charset !== undefined && charset.toLowerCase() !== "utf-8") return "The body is not UTF-8";
  const given = parsed.parameters.get("action");
  if (given !== undefined && given !== action) {
    return "The action of the Content-Type is not the WS-Addressing Action";
  }
  return undefined;
}

/** The UTF-8 text of a body of at most `maxBytes`, or why it is refused. */
async function readBody(
  response: SoapFetchResponse,
  maxBytes: number,
): Promise<Result<string, string>> {
  const tooLarge = { ok: false, error: "The response exceeds the byte limit" } as const;
  const declared = response.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    return tooLarge;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => {});
        return tooLarge;
      }
      chunks.push(value);
    }
  } else {
    const encoded = new TextEncoder().encode(await response.text());
    total = encoded.byteLength;
    if (total > maxBytes) return tooLarge;
    chunks.push(encoded);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, value: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { ok: false, error: "The response is not UTF-8" };
  }
}

interface Encoded {
  readonly action: string;
  readonly soapId: string;
  readonly to: string;
}

interface Exchange extends Encoded {
  readonly controller: AbortController;
}

/** A request waiting for its reply, under the id of its HTTP exchange. */
interface Pending {
  readonly action: string;
  /** Its WS-Addressing `MessageID`, which the reply relates to. */
  readonly messageId: string;
  /** What the last reply encoded for it is written as. */
  answer?: { readonly status: SoapAnswer["status"]; readonly action: string };
  readonly resolve: (answer: SoapAnswer) => void;
}

/**
 * The channel of one logical session. Every CALL is POSTed to the destination
 * read when it is written, and its write resolves once `fetch` has it; its
 * response, a Fault included, reaches the engine only after its `RelatesTo`, its
 * `Action`, its status and its `Content-Type` are checked, and as a refused reply
 * (`invalid-response`) otherwise. A failed exchange is lost: `transport` when
 * nothing left, `outcome-unknown` otherwise, never retried. A CALL that the engine
 * gives up on (canceled, a deadline) has its exchange aborted.
 */
export function createSoapChannel(options: SoapChannelOptions): SoapChannel {
  const { dialect, role, identity, destination, from } = options;
  const fetchFn = options.fetch;
  const maxBytes = options.limits?.maxBytes ?? DEFAULT_MAX_BYTES;
  const own = dialect.services[role];
  const peer = peerOf(role);
  const encoded = new Map<string, Encoded>();
  const exchanges = new Map<string, Exchange>();
  // By exchange id: what the engine knows a request by, never its MessageID.
  const pending = new Map<string, Pending>();
  // The MessageIDs of those requests: one exchange each reaches the engine.
  const inProgress = new Set<string>();
  let exchangeCount = 0;
  let listener: ChannelListener | undefined;
  let closed = false;

  // Never after the end: `settle` and `request` check it first.
  const tell = (message: InboundMessage): void => listener?.message(message);

  const refuseReply = (messageId: string, message: string): void =>
    tell({ kind: "refused", reason: "invalid-payload", message, refused: "result", messageId });

  /** A Fault this side answers with, never naming what the peer sent. */
  function fault(
    code: SoapFaultCode,
    reason: string,
    relatesTo: string,
    subcodes: readonly SoapQName[] = [],
  ): SoapAnswer {
    const body = encodeSoapFault({ code, subcodes, reason, addressing: { relatesTo } });
    // The reasons and subcodes are this module's constants.
    if (!body.ok) throw new Error("A Fault of the channel could not be encoded");
    const status = code === "Sender" ? 400 : 500;
    return { status, contentType: soapContentType(WSA_FAULT_ACTION), body: body.value };
  }

  function encodeCall(
    message: Extract<OutboundMessage, { kind: "call" }>,
  ): Result<EncodedMessage, unknown> {
    const target = destination();
    if (target === undefined) {
      return { ok: false, error: new NotTransmittedError("No callback address is accepted") };
    }
    const soapId = soapMessageId(message.messageId);
    const raw = encodeSoapRequest(dialect, {
      sender: role,
      action: message.action as never,
      chargeBoxIdentity: identity,
      payload: message.payload as never,
      addressing: { messageId: soapId, to: target.url, ...(from !== undefined && { from }) },
    });
    if (!raw.ok) return { ok: false, error: raw.error };
    // What the peer reads, which the engine checks: not the caller's object.
    const read = decodeSoap(dialect, raw.value, { role: peer });
    if (!read.ok || read.value.kind !== "request") return { ok: false, error: read };
    encoded.delete(message.messageId);
    encoded.set(message.messageId, { action: message.action, soapId, to: target.url });
    // The oldest goes: a CALL encoded and never written leaves nothing for long.
    if (encoded.size > MAX_ENCODED) encoded.delete(encoded.keys().next().value!);
    return { ok: true, value: { raw: raw.value, payload: read.value.payload } };
  }

  function encodeReply(
    message: Extract<OutboundMessage, { kind: "result" | "error" }>,
  ): Result<EncodedMessage, unknown> {
    const waiting = pending.get(message.messageId);
    if (waiting === undefined) {
      return { ok: false, error: new Error("No request waits for this reply") };
    }
    const relatesTo = waiting.messageId;
    if (message.kind === "error") {
      const code = SENDER_CODES.has(message.code) ? "Sender" : "Receiver";
      // The OCPP-J code alone: its description may hold the peer's content.
      const answer = fault(code, message.code, relatesTo);
      waiting.answer = { status: answer.status, action: WSA_FAULT_ACTION };
      return { ok: true, value: { raw: answer.body, payload: {} } };
    }
    const raw = encodeSoapResponse(dialect, {
      requester: peer,
      action: waiting.action as never,
      payload: message.payload as never,
      addressing: { relatesTo },
    });
    if (!raw.ok) return { ok: false, error: raw.error };
    const read = decodeSoap(dialect, raw.value, { role: peer });
    if (!read.ok || read.value.kind !== "response") return { ok: false, error: read };
    const action = own.operations[waiting.action]!.response.action;
    waiting.answer = { status: 200, action };
    return { ok: true, value: { raw: raw.value, payload: read.value.payload } };
  }

  async function settle(messageId: string, exchange: Exchange, response: SoapFetchResponse) {
    if (response.status >= 300 && response.status < 400) {
      return refuseReply(messageId, "The peer answered with a redirect, which is not followed");
    }
    const body = await readBody(response, maxBytes);
    if (exchange.controller.signal.aborted) return;
    if (!body.ok) return refuseReply(messageId, body.error);
    const read = decodeSoap(dialect, body.value, {
      role,
      ...(options.limits && { limits: options.limits }),
    });
    if (!read.ok) return refuseReply(messageId, `The response was refused: ${read.error.reason}`);
    const reply = read.value;
    if (reply.kind === "request") return refuseReply(messageId, "The response is a request");
    const { relatesTo, action } = reply.addressing;
    if (relatesTo !== exchange.soapId) {
      return refuseReply(messageId, "The RelatesTo of the response is not the request's MessageID");
    }
    if (action === undefined) return refuseReply(messageId, "The Fault has no Action");
    const typed = checkSoapContentType(response.headers.get("content-type"), action);
    if (typed !== undefined) return refuseReply(messageId, typed);
    if (reply.kind === "response") {
      if (reply.action !== exchange.action) {
        return refuseReply(messageId, "The response is not that of the request's action");
      }
      if (response.status !== 200) {
        return refuseReply(messageId, "A response is not carried with HTTP 200");
      }
      return tell({ kind: "result", messageId, payload: reply.payload });
    }
    if (response.status !== 400 && response.status !== 500) {
      return refuseReply(messageId, "A Fault is not carried with HTTP 400 or 500");
    }
    const { code, subcodes, reasons } = reply.fault;
    tell({
      kind: "error",
      messageId,
      code,
      description: reasons[0]!.text,
      details: { subcodes: subcodes.map(({ namespace, local }) => ({ namespace, local })) },
    });
  }

  function writeCall(raw: string, messageId: string): Promise<void> {
    const sent = encoded.get(messageId);
    encoded.delete(messageId);
    if (sent === undefined) {
      return Promise.reject(new NotTransmittedError("The CALL was not encoded by this channel"));
    }
    const target = destination();
    if (target?.url !== sent.to) {
      return Promise.reject(
        new NotTransmittedError("The callback address changed after the CALL was encoded"),
      );
    }
    const controller = new AbortController();
    const exchange = { ...sent, controller };
    const init: SoapFetchInit = {
      method: "POST",
      headers: {
        ...target.headers,
        "content-type": soapContentType(
          dialect.services[peer].operations[sent.action]!.request.action,
        ),
      },
      body: raw,
      signal: controller.signal,
      redirect: "manual",
    };
    let response: Promise<SoapFetchResponse>;
    try {
      response = Promise.resolve(fetchFn(target.url, init));
    } catch (cause) {
      return Promise.reject(new NotTransmittedError("The request could not start", { cause }));
    }
    exchanges.set(messageId, exchange);
    const done = (): void => {
      if (exchanges.get(messageId) === exchange) exchanges.delete(messageId);
    };
    response
      .then((answer) => settle(messageId, exchange, answer))
      .then(done, (cause: unknown) => {
        done();
        if (!closed) listener?.lost(messageId, lostCause(cause));
      });
    return Promise.resolve();
  }

  function writeReply(raw: string, messageId: string): Promise<void> {
    const waiting = pending.get(messageId);
    if (waiting?.answer === undefined) {
      return Promise.reject(new NotTransmittedError("No request waits for this reply"));
    }
    const { status, action } = waiting.answer;
    waiting.resolve({ status, contentType: soapContentType(action), body: raw });
    return Promise.resolve();
  }

  const channel: Channel = {
    encode(message): Result<EncodedMessage, unknown> {
      try {
        if (message.kind === "call") return encodeCall(message);
        if (message.kind === "result" || message.kind === "error") return encodeReply(message);
        return { ok: false, error: new Error(`OCPP-S has no ${message.kind}`) };
      } catch (error) {
        return { ok: false, error };
      }
    },
    write(raw: string, head?: MessageHead): Promise<void> {
      if (closed) return Promise.reject(new NotTransmittedError("The session ended"));
      if (head?.kind === "call") return writeCall(raw, head.messageId);
      if (head?.kind === "result" || head?.kind === "error") {
        return writeReply(raw, head.messageId);
      }
      return Promise.reject(new NotTransmittedError("A SOAP channel writes CALLs and replies"));
    },
    subscribe(given) {
      listener = given;
    },
    abandon(messageId) {
      exchanges.get(messageId)?.controller.abort(new Error("The CALL was given up"));
    },
  };

  return {
    channel,
    request(message, signal) {
      const { messageId, replyTo, faultTo } = message.addressing;
      if (closed) return Promise.resolve(fault("Receiver", "The session ended", messageId));
      if (message.chargeBoxIdentity !== identity) {
        return Promise.resolve(fault("Sender", "The request is for another station", messageId));
      }
      // Asynchronous replies are not supported.
      if (
        [replyTo, faultTo].some((address) => address !== undefined && address !== WSA_ANONYMOUS)
      ) {
        return Promise.resolve(
          fault("Sender", "Only the anonymous address is supported", messageId, [
            INVALID_ADDRESSING,
            wsaCode("OnlyAnonymousAddressSupported"),
          ]),
        );
      }
      // Each HTTP exchange keeps its reply: a MessageID in progress is not taken twice.
      if (inProgress.has(messageId)) {
        return Promise.resolve(
          fault("Sender", "A request with this MessageID is in progress", messageId, [
            INVALID_ADDRESSING,
            wsaCode("DuplicateMessageID"),
          ]),
        );
      }
      if (signal?.aborted) return Promise.resolve(fault("Receiver", "Aborted", messageId));
      // Opaque, and of this channel alone: the engine never sees a MessageID, so
      // the peer's ids cannot reach the correlation of another exchange.
      exchangeCount += 1;
      const exchangeId = `soap-${exchangeCount}`;
      return new Promise<SoapAnswer>((given) => {
        const resolve = (answer: SoapAnswer): void => {
          pending.delete(exchangeId);
          inProgress.delete(messageId);
          given(answer);
        };
        const entry: Pending = { action: message.action, messageId, resolve };
        pending.set(exchangeId, entry);
        inProgress.add(messageId);
        signal?.addEventListener(
          "abort",
          () => {
            if (pending.get(exchangeId) === entry) resolve(fault("Receiver", "Aborted", messageId));
          },
          { once: true },
        );
        tell({
          kind: "call",
          messageId: exchangeId,
          action: message.action,
          payload: message.payload,
        });
      });
    },
    close(cause) {
      if (closed) return;
      closed = true;
      encoded.clear();
      for (const exchange of exchanges.values()) {
        exchange.controller.abort(new Error("The session ended"));
      }
      exchanges.clear();
      // Each resolution deletes its own entry, which a Map iteration allows.
      for (const entry of pending.values()) {
        entry.resolve(fault("Receiver", "The session ended", entry.messageId));
      }
      listener?.closed(cause);
    },
    get busy() {
      return exchanges.size + pending.size;
    },
  };
}
