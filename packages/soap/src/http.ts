// What the SOAP endpoints read of an HTTP request and give back: shapes a WHATWG
// `Request` and a plain object satisfy, so that any runtime's server adapts.
import type { Role } from "@open-ocpp-stack/ocpp-ts/model";
import { readBoundedBody } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import { checkSoapContentType, checkSoapMediaType, replyAddressing } from "./channel.js";
import {
  WSA_ADDRESSING_FAULT_ACTION,
  WSA_ANONYMOUS,
  WSA_FAULT_ACTION,
  WSA_NAMESPACE,
  decodeSoap,
  encodeSoapFault,
  soapContentType,
} from "./codec.js";
import type { SoapFaultCode, SoapMessage, SoapQName } from "./codec.js";
import type { SoapDialect } from "./dialect.js";

/** An HTTP request, as the host's server received it: a WHATWG `Request` is one. */
export interface SoapHttpRequest {
  readonly method: string;
  readonly headers: { get(name: string): string | null };
  /** Read as a stream, within the byte limit; null is an empty body. */
  readonly body: ReadableStream<Uint8Array> | null;
  /** Aborted when the client goes away: the request is then forgotten. */
  readonly signal?: AbortSignal;
}

/** The answer to write: its status, its headers and its UTF-8 body. */
export interface SoapHttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

const wsaCode = (local: string): SoapQName => ({ namespace: WSA_NAMESPACE, local });

/** An answer with no SOAP envelope, for what is refused before one is read. */
export const plain = (status: number, headers: Record<string, string> = {}): SoapHttpResponse => ({
  status,
  headers,
  body: "",
});

/**
 * A Fault, on the status its code has (SOAP 1.2 Part 2 §7.5.2.2): related to
 * the request when its `MessageID` was read, then with a `MessageID` and `To`
 * of its own ({@link replyAddressing}), with the WS-Addressing fault action for
 * a WS-Addressing fault.
 */
export function faultAnswer(
  code: SoapFaultCode,
  reason: string,
  options: {
    readonly relatesTo?: string | undefined;
    readonly subcodes?: readonly SoapQName[];
    readonly problemAction?: string | undefined;
  } = {},
): SoapHttpResponse {
  const subcodes = options.subcodes ?? [];
  const action =
    subcodes[0]?.namespace === WSA_NAMESPACE ? WSA_ADDRESSING_FAULT_ACTION : WSA_FAULT_ACTION;
  const written = (problemAction: string | undefined) =>
    encodeSoapFault({
      code,
      subcodes,
      reason,
      action,
      ...(options.relatesTo !== undefined && { addressing: replyAddressing(options.relatesTo) }),
      ...(problemAction !== undefined && { problemAction }),
    });
  // A peer value the encoder refuses (a MessageID or an action it would not write
  // back) costs the Fault its addressing or its detail, never the Fault.
  let body = written(options.problemAction);
  if (!body.ok) body = written(undefined);
  if (!body.ok) body = encodeSoapFault({ code, subcodes, reason, action });
  if (!body.ok) throw new Error("A Fault of the endpoint could not be encoded");
  return {
    status: code === "Sender" ? 400 : 500,
    headers: { "content-type": soapContentType(action) },
    body: body.value,
  };
}

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

/** The request actions of the service `role` serves. */
const actionsOf = (dialect: SoapDialect, role: Role): ReadonlySet<string> =>
  new Set(Object.values(dialect.services[role].operations).map(({ request }) => request.action));

type SoapRequest = Extract<SoapMessage, { kind: "request" }>;

/**
 * The first two steps of a request (ADR 0019, D4): HTTP authentication before
 * any of the body is read, then the bounded read and the decoding. The
 * principal, the request and its text, or the answer that refuses it.
 */
export async function admit(
  request: SoapHttpRequest,
  options: {
    readonly authenticate: (request: SoapHttpRequest) => unknown;
    readonly maxBytes: number;
    readonly role: Role;
    /** The dialect of the version the endpoint serves. */
    readonly dialect: SoapDialect;
    /** The headers of a 401: the host's challenge. */
    readonly unauthorized?: Readonly<Record<string, string>> | undefined;
  },
): Promise<
  | SoapHttpResponse
  | { readonly principal: unknown; readonly message: SoapRequest; readonly raw: string }
> {
  if (request.method !== "POST") return plain(405, { allow: "POST" });
  let principal: unknown;
  try {
    principal = await options.authenticate(request);
  } catch {
    return plain(500);
  }
  if (principal === undefined) return plain(401, { ...options.unauthorized });
  const type = request.headers.get("content-type");
  if (checkSoapMediaType(type) !== undefined) return plain(415);
  const { maxBytes } = options;
  const length = request.headers.get("content-length");
  if (length !== null && /^\d+$/.test(length.trim()) && Number(length) > maxBytes) {
    void request.body?.cancel().catch(() => {});
    return plain(413);
  }
  const signal = request.signal ?? new AbortController().signal;
  const bytes = await readBoundedBody(request.body, maxBytes, signal);
  if (bytes === "too-large") return plain(413);
  if (!(bytes instanceof Uint8Array)) return faultAnswer("Receiver", "The body could not be read");
  let text: string;
  try {
    text = strictUtf8.decode(bytes);
  } catch {
    return faultAnswer("Sender", "The body is not UTF-8");
  }
  const { dialect } = options;
  const decoded = decodeSoap(dialect, text, {
    role: options.role,
    limits: { maxBytes },
    reply: true,
  });
  if (!decoded.ok) {
    const { reason, faultCode, reply } = decoded.error;
    // An Action no operation of this service has, whatever the body: an unknown
    // action, one this binding does not carry (ADR 0019), or a body of a known
    // operation under an unknown action. A known action with another body is
    // an action-mismatch, below.
    const unknownAction =
      reply?.action !== undefined && !actionsOf(dialect, options.role).has(reply.action);
    if (reason === "unknown-operation" || (reason === "action-mismatch" && unknownAction)) {
      return faultAnswer("Sender", "The action is not supported", {
        relatesTo: reply?.messageId,
        subcodes: [wsaCode("ActionNotSupported")],
        problemAction: reply?.action,
      });
    }
    return faultAnswer(faultCode, "The message is refused", { relatesTo: reply?.messageId });
  }
  const message = decoded.value;
  if (message.kind !== "request") {
    return faultAnswer("Sender", "Only requests are served", {
      relatesTo: message.addressing.messageId,
    });
  }
  const relatesTo = message.addressing.messageId;
  if (checkSoapContentType(type, message.addressing.action) !== undefined) {
    return faultAnswer("Sender", "The Content-Type action is not the Action", { relatesTo });
  }
  // Refused before any later step can act on its addresses (its From included).
  const { replyTo, faultTo } = message.addressing;
  if ([replyTo, faultTo].some((address) => address !== undefined && address !== WSA_ANONYMOUS)) {
    return faultAnswer("Sender", "Only the anonymous address is supported", {
      relatesTo,
      subcodes: [wsaCode("InvalidAddressingHeader"), wsaCode("OnlyAnonymousAddressSupported")],
    });
  }
  return { principal, message, raw: text };
}
