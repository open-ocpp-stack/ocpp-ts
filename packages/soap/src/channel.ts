// The channel of one OCPP-S logical session (ADR 0019): the RPC engine's messages
// as SOAP envelopes, each CALL on an HTTP exchange of its own, each reply on the
// exchange of its request.
import type { Result, Role } from "@open-ocpp-stack/ocpp-ts/model";
import type { Scheduler } from "@open-ocpp-stack/ocpp-ts/rpc";
import {
  NotTransmittedError,
  PayloadRefusedError,
  discardBody,
  readBoundedBody,
  systemScheduler,
} from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import type {
  AsideMessage,
  Channel,
  ChannelListener,
  EncodedMessage,
  InboundMessage,
  MessageEnvelope,
  MessageHead,
  OutboundMessage,
} from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import {
  WSA_ADDRESSING_FAULT_ACTION,
  WSA_ANONYMOUS,
  WSA_FAULT_ACTION,
  WSA_NAMESPACE,
  cxfFaultAction,
  decodeSoap,
  encodeSoapFault,
  readSoap,
  soapContentType,
  writeRequest,
  writeResponse,
} from "./codec.js";
import type {
  SoapEncodeFailure,
  SoapFaultCode,
  SoapLimits,
  SoapMessage,
  SoapQName,
  SoapReplyAddressing,
} from "./codec.js";
import { diagnosticOf } from "./validation.js";
import type { SoapDialect } from "./dialect.js";
import { isXmlText } from "./xml.js";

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
  /** Read as a stream, within the byte limit; null is an empty body. */
  readonly body: ReadableStream<Uint8Array> | null;
}

/**
 * An HTTP client, as `globalThis.fetch`: its TLS, client certificates, proxies
 * and the destination it connects to are its own (ADR 0019, D3 and D4). A
 * rejection with a `NotTransmittedError` proves that no part of the request left.
 * What it throws or rejects with is kept as it is, as a `cause` in the outcome
 * of the CALL: a client must not quote the headers it is given in its errors.
 */
export type SoapFetch = (url: string, init: SoapFetchInit) => Promise<SoapFetchResponse>;

/** Where the CALLs of this side go, and the credentials for that address alone. */
export interface SoapDestination {
  readonly url: string;
  /** Sent with every CALL to `url`; the channel's own headers take precedence. */
  readonly headers?: Readonly<Record<string, string>>;
}

export interface SoapChannelOptions {
  readonly dialect: SoapDialect;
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
  /**
   * The longest a request the channel is handed waits for its reply: past it,
   * it is answered with a Receiver Fault, whatever the engine does. 60 s by default.
   */
  readonly requestMs?: number;
  /** What `requestMs` is counted with: the endpoint's. Timers by default. */
  readonly scheduler?: Scheduler;
  /**
   * Whether a rejection of `fetch` proves that no byte of the request left,
   * which only the contract of the HTTP client can say: {@link isConnectFailure}
   * for a client that connects directly, without a proxy or retries of its own.
   * A `NotTransmittedError` always does. None other by default.
   */
  readonly notTransmitted?: (cause: unknown) => boolean;
  /**
   * Reads the Faults of an Apache CXF peer, such as SteVe, as Faults (#341):
   * a Fault addressed with CXF's default fault action of the operation that
   * was called ({@link cxfFaultAction}), and such a `Sender` Fault on HTTP 500
   * as well as 400. Nothing else is loosened, and every such Fault names its
   * deviations in `details.deviations`. Off by default: those Faults are
   * refused replies (`invalid-response`).
   */
  readonly cxfFaults?: boolean;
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
   * session's identity, and resolves with its HTTP answer: the engine's reply,
   * or a Receiver Fault once aborted, past `requestMs` or at the end. Never
   * rejects, and always resolves. `raw` is its text, for an endpoint that
   * observes its messages.
   */
  request(message: SoapRequest, signal?: AbortSignal, raw?: string): Promise<SoapAnswer>;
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
 * Why a CALL's exchange ended without a SOAP reply: an HTTP answer that is no
 * SOAP envelope, or a body that could not be read. The outcome is unknown.
 */
export class SoapHttpError extends Error {
  override readonly name = "SoapHttpError";
  /** The status of the HTTP answer. */
  readonly status: number;
  constructor(message: string, status: number, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
  }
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
 * Codes of Node.js and undici for a connection that failed before any byte of a
 * request was written: refused, unresolved, unreachable, timed out connecting,
 * or a certificate refused in the handshake.
 */
const CONNECT_CODES: ReadonlySet<string> = new Set([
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
/** How deep `cause` chains are followed. */
const MAX_CAUSES = 8;

/**
 * Whether `cause`, or one of the first causes it chains, carries one of the
 * connection codes of Node.js and undici: true only for a `fetch` that connects
 * to the destination itself. Behind a proxy, the connection refused may be the
 * proxy's, after the request reached it; a client that retries may have sent
 * an earlier attempt. Cyclic chains are safe.
 */
export function isConnectFailure(cause: unknown): boolean {
  const seen = new Set<object>();
  let current = cause;
  for (let depth = 0; depth < MAX_CAUSES; depth += 1) {
    if (typeof current !== "object" || current === null || seen.has(current)) return false;
    seen.add(current);
    const { code, cause: inner } = current as { code?: unknown; cause?: unknown };
    if (typeof code === "string" && CONNECT_CODES.has(code)) return true;
    current = inner;
  }
  return false;
}

const DEFAULT_MAX_BYTES = 262_144;
const DEFAULT_REQUEST_MS = 60_000;
// Lowercase only: an uppercase spelling is another id, which must not map onto it.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The WS-Addressing `MessageID` of a CALL: an absolute IRI (WS-Addressing 1.0
 * Core §3.2), `urn:uuid:` for a lowercase UUID. Two ids never map to one.
 */
export function soapMessageId(messageId: string): string {
  return UUID.test(messageId)
    ? `urn:uuid:${messageId}`
    : `urn:ocpp-ts:id:${encodeURIComponent(messageId)}`;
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
 * Why a `Content-Type` does not carry a SOAP 1.2 message (RFC 3902), or
 * undefined when it does: `application/soap+xml`, UTF-8 if a charset is given.
 */
export function checkSoapMediaType(header: string | null): string | undefined {
  const parsed = header === null ? undefined : parseMediaType(header);
  if (parsed?.type !== "application/soap+xml") return "The body is not application/soap+xml";
  const charset = parsed.parameters.get("charset");
  if (charset !== undefined && charset.toLowerCase() !== "utf-8") return "The body is not UTF-8";
  return undefined;
}

/**
 * Why a `Content-Type` does not carry a SOAP 1.2 message of `action`, or
 * undefined when it does: as a SOAP media type, with an `action` parameter, when
 * there is one, equal to the WS-Addressing `Action` (RFC 3902).
 */
export function checkSoapContentType(header: string | null, action: string): string | undefined {
  const refused = checkSoapMediaType(header);
  if (refused !== undefined) return refused;
  const given = parseMediaType(header!)!.parameters.get("action");
  return given === undefined || given === action
    ? undefined
    : "The action of the Content-Type is not the WS-Addressing Action";
}

/**
 * `requestMs`, or its default: a positive number of milliseconds, finite.
 *
 * @throws TypeError otherwise.
 */
export function checkRequestMs(value: number | undefined): number {
  const ms = value ?? DEFAULT_REQUEST_MS;
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) {
    throw new TypeError("requestMs must be a positive, finite number of milliseconds");
  }
  return ms;
}

const statusOf = (code: SoapFaultCode): 400 | 500 => (code === "Sender" ? 400 : 500);
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * The addressing of a response or a Fault this side writes: the `MessageID`
 * and `To` that OCPP-S 1.6 §3.5 and §3.9 mark "Required: Yes", besides the
 * `RelatesTo` of §3.6. `To` is the anonymous address, where a reply goes when
 * the request's `ReplyTo` is anonymous (WS-Addressing 1.0 Core §3.4), the only
 * one OCPP-S allows (§3.8). Applied to 1.2 and 1.5 as well: implementation policy.
 */
export function replyAddressing(relatesTo: string): SoapReplyAddressing {
  return { messageId: soapMessageId(crypto.randomUUID()), relatesTo, to: WSA_ANONYMOUS };
}

/** What the endpoints that observe their messages are told of one that was decoded. */
function envelopeOf(message: SoapMessage): MessageEnvelope {
  const { addressing } = message;
  return message.kind === "fault" ? { addressing } : { addressing, payload: message.payload };
}

/** What a CALL's write needs, made by `encode` and handed back by the engine. */
class CallMeta {
  constructor(
    readonly action: string,
    readonly soapId: string,
    readonly to: string,
  ) {}
}

/** What a reply's write answers its request with. */
class ReplyMeta {
  constructor(
    readonly status: SoapAnswer["status"],
    readonly action: string,
  ) {}
}

interface Exchange {
  readonly meta: CallMeta;
  readonly controller: AbortController;
}

/** A request waiting for its reply, under the id of its HTTP exchange. */
interface Pending {
  readonly action: string;
  /** Its WS-Addressing `MessageID`, which the reply relates to. */
  readonly messageId: string;
  /** Answers it, once: the first answer wins. */
  readonly finish: (answer: SoapAnswer) => void;
}

/**
 * The channel of one logical session. Every CALL is POSTed to the destination
 * read when it is written, and its write resolves once `fetch` has it; its
 * response, a Fault included, reaches the engine only once its `Content-Type`,
 * `RelatesTo`, `Action` and status are checked. An answer that is no SOAP
 * envelope, or cannot be read, loses the CALL (`outcome-unknown`); a SOAP reply
 * that does not answer it is a refused reply (`invalid-response`). Nothing is
 * retried. A CALL that the engine gives up on (canceled, a deadline) has its
 * exchange released at once, whatever the HTTP client does with the abort.
 */
export function createSoapChannel(options: SoapChannelOptions): SoapChannel {
  const { dialect, role, identity, destination, from } = options;
  const fetchFn = options.fetch;
  const maxBytes = options.limits?.maxBytes ?? DEFAULT_MAX_BYTES;
  const requestMs = checkRequestMs(options.requestMs);
  if (options.cxfFaults !== undefined && typeof options.cxfFaults !== "boolean") {
    throw new TypeError("cxfFaults must be a boolean");
  }
  const scheduler = options.scheduler ?? systemScheduler;
  const notTransmitted = options.notTransmitted ?? (() => false);
  const own = dialect.services[role];
  const peer: Role = role === "station" ? "csms" : "station";
  const exchanges = new Map<string, Exchange>();
  // By exchange id: what the engine knows a request by, never its MessageID.
  const pending = new Map<string, Pending>();
  // The MessageIDs of those requests: one exchange each reaches the engine.
  const inProgress = new Set<string>();
  let exchangeCount = 0;
  let listener: ChannelListener | undefined;
  let closed = false;

  /** `raw`: the text of the message, given with its envelope to a listener that has a use for it. */
  const tell = (
    message: InboundMessage,
    raw: string | undefined,
    read?: SoapMessage | undefined,
  ): void => {
    if (closed) return;
    listener?.message(
      listener.aside ? { ...message, raw, ...(read && { envelope: envelopeOf(read) }) } : message,
    );
  };
  const lose = (messageId: string, cause: unknown): void => {
    if (!closed) listener?.lost(messageId, cause);
  };
  const refuseReply = (messageId: string, message: string, raw: string, read?: SoapMessage): void =>
    tell(
      {
        kind: "refused",
        reason: "invalid-payload",
        message,
        refused: "result",
        messageId,
      },
      raw,
      read,
    );
  /** Tells of a text the engine does not see: it ignores what comes after its end. */
  const aside = (message: AsideMessage): void => listener?.aside?.(message);
  /** The same of a Fault that this channel answers with by itself. */
  const asideFault = (
    { body, status }: SoapAnswer,
    addressing: SoapReplyAddressing,
    given: Pick<AsideMessage, "action" | "messageId">,
  ): void =>
    aside({
      ...given,
      direction: "outgoing",
      kind: "error",
      code: status === 400 ? "Sender" : "Receiver",
      raw: body,
      envelope: { addressing },
      verdict: "valid",
    });

  /** A Fault this side answers with. `reason` never names what the peer sent, unless a handler gave it. */
  function fault(
    code: SoapFaultCode,
    reason: string,
    addressing: SoapReplyAddressing,
    subcodes: readonly SoapQName[] = [],
  ): SoapAnswer {
    // The faults WS-Addressing defines carry its own fault action (SOAP Binding §6).
    const action =
      subcodes[0] === INVALID_ADDRESSING ? WSA_ADDRESSING_FAULT_ACTION : WSA_FAULT_ACTION;
    const body = encodeSoapFault({ code, subcodes, reason, addressing, action });
    // Each reason is XML text, and the subcodes are this module's constants.
    if (!body.ok) throw new Error("A Fault of the channel could not be encoded");
    return { status: statusOf(code), contentType: soapContentType(action), body: body.value };
  }

  function encodeCall(
    message: Extract<OutboundMessage, { kind: "call" }>,
    unchecked: boolean,
  ): Result<EncodedMessage, unknown> {
    const target = destination();
    if (target === undefined) {
      return { ok: false, error: new NotTransmittedError("No callback address is accepted") };
    }
    const soapId = soapMessageId(message.messageId);
    const request = {
      sender: role,
      action: message.action as never,
      chargeBoxIdentity: identity,
      payload: message.payload as never,
      addressing: { messageId: soapId, to: target.url, ...(from !== undefined && { from }) },
    };
    const raw = writeRequest(dialect, request, unchecked);
    if (!raw.ok) return { ok: false, error: refusalOf(raw.error) };
    // What the peer reads, which the engine checks: not the caller's object.
    const read = readSoap(dialect, raw.value, { role: peer }, unchecked);
    if (!read.ok || read.value.kind !== "request") return { ok: false, error: read };
    const meta = new CallMeta(message.action, soapId, target.url);
    const envelope = envelopeOf(read.value);
    return { ok: true, value: { raw: raw.value, payload: read.value.payload, meta, envelope } };
  }

  /**
   * A payload the encoder refuses is the engine's `invalid-payload`, not a
   * transport failure (ADR 0020); any other refusal is given as is.
   */
  function refusalOf(error: SoapEncodeFailure): unknown {
    const { reason, path, constraint } = error;
    return (reason === "invalid-payload" || reason === "invalid-text") &&
      constraint !== undefined &&
      path !== undefined
      ? new PayloadRefusedError(diagnosticOf(constraint, path))
      : error;
  }

  function encodeReply(
    message: Extract<OutboundMessage, { kind: "result" | "error" }>,
    unchecked: boolean,
  ): Result<EncodedMessage, unknown> {
    const waiting = pending.get(message.messageId);
    if (waiting === undefined) {
      return { ok: false, error: new Error("No request waits for this reply") };
    }
    const addressing = replyAddressing(waiting.messageId);
    if (message.kind === "error") {
      const code = SENDER_CODES.has(message.code) ? "Sender" : "Receiver";
      // A Fault has no place of its own for the OCPP-J code: the reason starts with it.
      // What XML cannot carry of a description is dropped with it, never the reply.
      const described = message.description !== "" && isXmlText(message.description);
      const reason = described ? `${message.code}: ${message.description}` : message.code;
      const answer = fault(code, reason, addressing);
      const meta = new ReplyMeta(answer.status, WSA_FAULT_ACTION);
      return { ok: true, value: { raw: answer.body, payload: {}, meta, envelope: { addressing } } };
    }
    const response = {
      requester: peer,
      action: waiting.action as never,
      payload: message.payload as never,
      addressing,
    };
    const raw = writeResponse(dialect, response, unchecked);
    if (!raw.ok) return { ok: false, error: raw.error };
    const read = readSoap(dialect, raw.value, { role: peer }, unchecked);
    if (!read.ok || read.value.kind !== "response") return { ok: false, error: read };
    const meta = new ReplyMeta(200, own.operations[waiting.action]!.response.action);
    const envelope = envelopeOf(read.value);
    return { ok: true, value: { raw: raw.value, payload: read.value.payload, meta, envelope } };
  }

  /** What becomes of the HTTP answer to the CALL `messageId`, still in progress. */
  async function settle(messageId: string, exchange: Exchange, response: SoapFetchResponse) {
    const { status } = response;
    const unknown = (message: string, cause?: unknown) =>
      lose(messageId, new SoapHttpError(message, status, cause === undefined ? {} : { cause }));
    if (status >= 300 && status < 400) {
      discardBody(response.body);
      return unknown("The peer answered with a redirect, which is not followed");
    }
    const contentType = response.headers.get("content-type");
    const notSoap = checkSoapMediaType(contentType);
    if (notSoap !== undefined) {
      discardBody(response.body);
      return unknown(`HTTP ${status} without a SOAP envelope: ${notSoap}`);
    }
    const declared = response.headers.get("content-length");
    if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
      discardBody(response.body);
      return unknown("The response exceeds the byte limit");
    }
    const bytes = await readBoundedBody(response.body, maxBytes, exchange.controller.signal);
    // Abandoned or ended meanwhile: the engine was told already.
    if (bytes === "ended" || exchanges.get(messageId) !== exchange) return;
    if (bytes === "too-large") return unknown("The response exceeds the byte limit");
    if (!(bytes instanceof Uint8Array)) {
      return unknown("The response could not be read", bytes.cause);
    }
    let text: string;
    try {
      text = strictUtf8.decode(bytes);
    } catch {
      return unknown("The response is not UTF-8");
    }
    // The one more Fault action that may answer this CALL, if asked for.
    const cxfAction =
      options.cxfFaults === true
        ? cxfFaultAction(dialect.services[peer], exchange.meta.action)
        : undefined;
    const read = decodeSoap(dialect, text, {
      role,
      ...(options.limits && { limits: options.limits }),
      ...(cxfAction !== undefined && { faultActions: [cxfAction] }),
    });
    if (!read.ok)
      return refuseReply(messageId, `The response was refused: ${read.error.reason}`, text);
    const reply = read.value;
    if (reply.kind === "request")
      return refuseReply(messageId, "The response is a request", text, reply);
    const { relatesTo, action } = reply.addressing;
    if (relatesTo !== exchange.meta.soapId) {
      return refuseReply(
        messageId,
        "The RelatesTo of the response is not the request's MessageID",
        text,
        reply,
      );
    }
    if (action === undefined) return refuseReply(messageId, "The Fault has no Action", text, reply);
    const typed = checkSoapContentType(contentType, action);
    if (typed !== undefined) return refuseReply(messageId, typed, text, reply);
    if (reply.kind === "response") {
      if (reply.action !== exchange.meta.action) {
        return refuseReply(
          messageId,
          "The response is not that of the request's action",
          text,
          reply,
        );
      }
      if (status !== 200)
        return refuseReply(messageId, "A response is not carried with HTTP 200", text, reply);
      return tell({ kind: "result", messageId, payload: reply.payload }, text, reply);
    }
    const { code, subcodes, reasons } = reply.fault;
    const deviations: string[] = [];
    if (cxfAction !== undefined && action === cxfAction) deviations.push("cxf-fault-action");
    // SOAP 1.2 Part 2 §7.5.2.2, table 20: Sender on 400, every other Fault on 500;
    // a CXF Fault may be a Sender one on 500.
    if (deviations.length > 0 && code === "Sender" && status === 500) {
      deviations.push("sender-on-500");
    } else if (status !== statusOf(code)) {
      return refuseReply(
        messageId,
        `A ${code} Fault is not carried with HTTP ${statusOf(code)}`,
        text,
        reply,
      );
    }
    tell(
      {
        kind: "error",
        messageId,
        code,
        description: reasons[0]!.text,
        details: {
          subcodes: subcodes.map(({ namespace, local }) => ({ namespace, local })),
          ...(deviations.length > 0 && { deviations }),
        },
      },
      text,
      reply,
    );
  }

  /** The option's verdict; one that throws proves nothing: outcome unknown. */
  const neverSent = (cause: unknown): boolean => {
    try {
      return notTransmitted(cause) === true;
    } catch {
      return false;
    }
  };

  function writeCall(raw: string, messageId: string, meta: unknown): Promise<void> {
    if (!(meta instanceof CallMeta)) {
      return Promise.reject(new NotTransmittedError("The CALL was not encoded by this channel"));
    }
    const target = destination();
    if (target?.url !== meta.to) {
      return Promise.reject(
        new NotTransmittedError("The callback address changed after the CALL was encoded"),
      );
    }
    // Before the client runs: the standard fetch quotes the value it refuses in its
    // error, which would put a credential in the outcome of the CALL. The errors of
    // an injected client are its own (SoapFetch).
    try {
      new Headers(target.headers);
    } catch {
      return Promise.reject(new NotTransmittedError("A header of the destination is not valid"));
    }
    const controller = new AbortController();
    const exchange: Exchange = { meta, controller };
    const init: SoapFetchInit = {
      method: "POST",
      headers: {
        ...target.headers,
        "content-type": soapContentType(
          dialect.services[peer].operations[meta.action]!.request.action,
        ),
      },
      body: raw,
      signal: controller.signal,
      redirect: "manual",
    };
    // Registered before the client runs: a client may cancel the CALL or close
    // the session synchronously, and abandon() must find the exchange then.
    exchanges.set(messageId, exchange);
    const current = (): boolean => exchanges.get(messageId) === exchange;
    let response: Promise<SoapFetchResponse>;
    try {
      response = Promise.resolve(fetchFn(target.url, init));
    } catch (cause) {
      // Released meanwhile: the engine was told already.
      if (!current()) return Promise.resolve();
      exchanges.delete(messageId);
      return Promise.reject(new NotTransmittedError("The request could not start", { cause }));
    }
    response
      .then((answer) => {
        // Released meanwhile: a late answer still holds a connection.
        if (!current()) return discardBody(answer.body);
        return settle(messageId, exchange, answer);
      })
      .then(
        () => {
          if (current()) exchanges.delete(messageId);
        },
        (cause: unknown) => {
          if (!current()) return;
          exchanges.delete(messageId);
          const proven = cause instanceof NotTransmittedError;
          lose(
            messageId,
            !proven && neverSent(cause)
              ? new NotTransmittedError("The request did not leave", { cause })
              : cause,
          );
        },
      );
    return Promise.resolve();
  }

  function writeReply(raw: string, messageId: string, meta: unknown): Promise<void> {
    const waiting = pending.get(messageId);
    if (waiting === undefined || !(meta instanceof ReplyMeta)) {
      return Promise.reject(new NotTransmittedError("No request waits for this reply"));
    }
    waiting.finish({ status: meta.status, contentType: soapContentType(meta.action), body: raw });
    return Promise.resolve();
  }

  const channel: Channel = {
    encode(message, unchecked = false): Result<EncodedMessage, unknown> {
      try {
        if (message.kind === "call") return encodeCall(message, unchecked);
        if (message.kind === "result" || message.kind === "error") {
          return encodeReply(message, unchecked);
        }
        return { ok: false, error: new Error(`OCPP-S has no ${message.kind}`) };
      } catch (error) {
        return { ok: false, error };
      }
    },
    write(raw: string, head?: MessageHead): Promise<void> {
      if (closed) return Promise.reject(new NotTransmittedError("The session ended"));
      if (head?.kind === "call") return writeCall(raw, head.messageId, head.meta);
      if (head?.kind === "result" || head?.kind === "error") {
        return writeReply(raw, head.messageId, head.meta);
      }
      return Promise.reject(new NotTransmittedError("A SOAP channel writes CALLs and replies"));
    },
    subscribe(given) {
      listener = given;
    },
    abandon(messageId) {
      const exchange = exchanges.get(messageId);
      if (exchange === undefined) return;
      // Released now, whether or not the client honours the abort.
      exchanges.delete(messageId);
      const cause = new Error("The CALL was given up");
      exchange.controller.abort(cause);
      // Not within the engine's own ending of the CALL: its place is freed after.
      queueMicrotask(() => lose(messageId, cause));
    },
  };

  return {
    channel,
    request(message, signal, raw) {
      const { messageId, replyTo, faultTo } = message.addressing;
      const { action } = message;
      const refuse = (reason: string, subcodes?: readonly SoapQName[]): Promise<SoapAnswer> => {
        const addressing = replyAddressing(messageId);
        const answer = fault("Sender", reason, addressing, subcodes);
        // Without an id: no exchange has one for the engine.
        aside({
          direction: "incoming",
          kind: "call",
          action,
          raw,
          envelope: envelopeOf(message),
          verdict: "refused",
        });
        asideFault(answer, addressing, { action });
        return Promise.resolve(answer);
      };
      if (closed)
        return Promise.resolve(fault("Receiver", "The session ended", replyAddressing(messageId)));
      if (message.chargeBoxIdentity !== identity) {
        return refuse("The request is for another station");
      }
      // Asynchronous replies are not supported.
      if (
        [replyTo, faultTo].some((address) => address !== undefined && address !== WSA_ANONYMOUS)
      ) {
        return refuse("Only the anonymous address is supported", [
          INVALID_ADDRESSING,
          wsaCode("OnlyAnonymousAddressSupported"),
        ]);
      }
      // Each HTTP exchange keeps its reply: a MessageID in progress is not taken twice.
      if (inProgress.has(messageId)) {
        return refuse("A request with this MessageID is in progress", [
          INVALID_ADDRESSING,
          wsaCode("DuplicateMessageID"),
        ]);
      }
      if (signal?.aborted)
        return Promise.resolve(fault("Receiver", "Aborted", replyAddressing(messageId)));
      // Opaque, and of this channel alone: the engine never sees a MessageID, so
      // the peer's ids cannot reach the correlation of another exchange.
      exchangeCount += 1;
      const exchangeId = `soap-${exchangeCount}`;
      return new Promise<SoapAnswer>((resolve) => {
        let cancelTimer = (): void => {};
        const giveUp = (reason: string): void => {
          const addressing = replyAddressing(messageId);
          const answer = fault("Receiver", reason, addressing);
          asideFault(answer, addressing, { action, messageId: exchangeId });
          entry.finish(answer);
        };
        const onAbort = (): void => giveUp("Aborted");
        const entry: Pending = {
          action,
          messageId,
          finish(answer) {
            if (pending.get(exchangeId) !== entry) return;
            pending.delete(exchangeId);
            inProgress.delete(messageId);
            cancelTimer();
            signal?.removeEventListener("abort", onAbort);
            resolve(answer);
          },
        };
        pending.set(exchangeId, entry);
        inProgress.add(messageId);
        signal?.addEventListener("abort", onAbort, { once: true });
        // Whatever the engine does with it: a reply it cannot encode or queue is never written.
        cancelTimer = scheduler.schedule(requestMs, () => giveUp("No reply in time"));
        tell(
          { kind: "call", messageId: exchangeId, action, payload: message.payload },
          raw,
          message,
        );
      });
    },
    close(cause) {
      if (closed) return;
      closed = true;
      for (const exchange of exchanges.values()) {
        exchange.controller.abort(new Error("The session ended"));
      }
      exchanges.clear();
      // Each answer deletes its own entry, which a Map iteration allows.
      for (const entry of pending.values()) {
        entry.finish(fault("Receiver", "The session ended", replyAddressing(entry.messageId)));
      }
      listener?.closed(cause);
    },
    get busy() {
      return exchanges.size + pending.size;
    },
  };
}
