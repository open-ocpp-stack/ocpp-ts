import type {
  CallAction,
  RequestOf,
  ResponseOf,
  Result,
  Role,
} from "@open-ocpp-stack/ocpp-ts/model";
import type { SoapDialect, SoapField, SoapService, SoapVersion } from "./dialect.js";
import type { SoapConstraint } from "./validation.js";
import {
  collapse,
  fractionDigitsOf,
  isAnyUri,
  isDateTime,
  isInt32,
  plainDecimal,
} from "./lexical.js";
import { escapeXml, isXmlText, readXml, type XmlElement, type XmlRefusal } from "./xml.js";

/** SOAP 1.2 envelope namespace (SOAP 1.2 Part 1 §5). */
export const SOAP12_NAMESPACE = "http://www.w3.org/2003/05/soap-envelope";
/** SOAP 1.1 envelope namespace, answered with a VersionMismatch fault. */
export const SOAP11_NAMESPACE = "http://schemas.xmlsoap.org/soap/envelope/";
/** WS-Addressing 1.0 namespace (WS-Addressing Core §1.2), as the WSDLs use it. */
export const WSA_NAMESPACE = "http://www.w3.org/2005/08/addressing";
/** The anonymous address: a reply on the HTTP response (WS-Addressing Core §2.1). */
export const WSA_ANONYMOUS = "http://www.w3.org/2005/08/addressing/anonymous";
/** The action of a SOAP Fault (WS-Addressing SOAP Binding §6). */
export const WSA_FAULT_ACTION = "http://www.w3.org/2005/08/addressing/soap/fault";
const WSA_REPLY = "http://www.w3.org/2005/08/addressing/reply";
/**
 * The action of a fault WS-Addressing itself defines, such as an invalid
 * addressing header (WS-Addressing SOAP Binding §6).
 */
export const WSA_ADDRESSING_FAULT_ACTION = "http://www.w3.org/2005/08/addressing/fault";

/**
 * The action Apache CXF gives a Fault its WSDL does not declare, for
 * `operation` of `service`: the WS-Addressing default action pattern
 * (WS-Addressing 1.0 Metadata §4.4.4), `:` after a URN target namespace and
 * `/` otherwise, with `SoapFault` as the fault name. CXF names an undeclared
 * fault after the class of the exception its service threw: SteVe 3.15.0 throws
 * `org.apache.cxf.binding.soap.SoapFault`, so this is the action it sends (#341),
 * and a CXF service throwing another exception sends another action, which this
 * one does not cover. Not an OCPP-S 1.6 action: the
 * WSDLs declare no fault, so a Fault is addressed with
 * {@link WSA_FAULT_ACTION}.
 */
export function cxfFaultAction(service: SoapService, operation: string): string {
  const { namespace, portType } = service;
  const delimiter = namespace.startsWith("urn:") ? ":" : "/";
  const base = delimiter === "/" && namespace.endsWith("/") ? namespace.slice(0, -1) : namespace;
  return [base, portType, operation, "Fault", "SoapFault"].join(delimiter);
}
// The roles of SOAP 1.2 Part 1 §2.2: an endpoint of OCPP-S is the ultimate
// receiver and the next node, and plays no other.
const ROLE_NEXT = `${SOAP12_NAMESPACE}/role/next`;
const ROLE_ULTIMATE = `${SOAP12_NAMESPACE}/role/ultimateReceiver`;

/** Bounds on a message the codec reads, checked before it is parsed. */
export interface SoapLimits {
  /** UTF-8 bytes of the whole message. Default 262,144. */
  readonly maxBytes?: number;
  /** Element nesting, the envelope counting 1. Default 32. */
  readonly maxDepth?: number;
  /** Elements in the whole message. Default 16,384. */
  readonly maxElements?: number;
  /** Attributes of one element, namespace declarations included. Default 32. */
  readonly maxAttributes?: number;
}

const DEFAULT_LIMITS = {
  maxBytes: 262_144,
  maxDepth: 32,
  maxElements: 16_384,
  maxAttributes: 32,
} as const;

/** The WS-Addressing headers of a request. */
export interface SoapRequestAddressing {
  readonly messageId: string;
  /** The address of the service called. */
  readonly to: string;
  /** The sender's address: for a station, the endpoint of its own service. */
  readonly from?: string;
  /** Where the response goes. Default: the anonymous address. */
  readonly replyTo?: string;
  /** Where a Fault goes, when not to `replyTo`. */
  readonly faultTo?: string;
}

/** The WS-Addressing headers of a response or a Fault. */
export interface SoapReplyAddressing {
  /** The `MessageID` of the request answered. */
  readonly relatesTo: string;
  readonly messageId?: string;
  readonly to?: string;
}

/** A SOAP 1.2 Fault code value (SOAP 1.2 Part 1 §5.4.6). */
export type SoapFaultCode =
  | "VersionMismatch"
  | "MustUnderstand"
  | "DataEncodingUnknown"
  | "Sender"
  | "Receiver";

const FAULT_CODES: readonly SoapFaultCode[] = [
  "VersionMismatch",
  "MustUnderstand",
  "DataEncodingUnknown",
  "Sender",
  "Receiver",
];

/** A qualified name, such as a Fault subcode. */
export interface SoapQName {
  readonly namespace: string;
  readonly local: string;
}

export interface SoapFault {
  readonly code: SoapFaultCode;
  /** The Subcode values, outermost first. */
  readonly subcodes: readonly SoapQName[];
  /** At least one `Reason/Text`, with its `xml:lang`. */
  readonly reasons: readonly { readonly lang: string; readonly text: string }[];
  /** Whether the fault carried a `Detail`, which the codec does not read. */
  readonly detail: boolean;
}

// Spelled per version: `BindingFor` does not resolve for a version left generic.
type SoapActions<S extends Role> = {
  readonly "1.2": CallAction<"1.2", S, "soap">;
  readonly "1.5": CallAction<"1.5", S, "soap">;
  readonly "1.6": CallAction<"1.6", S, "soap">;
};
/** The actions `S` may call on SOAP in version `V`. */
type ActionOf<V extends SoapVersion, S extends Role> = SoapActions<S>[V];
type SoapRequests<A> = {
  readonly "1.2": A extends CallAction<"1.2", Role, "soap"> ? RequestOf<"1.2", A, "soap"> : never;
  readonly "1.5": A extends CallAction<"1.5", Role, "soap"> ? RequestOf<"1.5", A, "soap"> : never;
  readonly "1.6": A extends CallAction<"1.6", Role, "soap"> ? RequestOf<"1.6", A, "soap"> : never;
};
type SoapResponses<A> = {
  readonly "1.2": A extends CallAction<"1.2", Role, "soap"> ? ResponseOf<"1.2", A, "soap"> : never;
  readonly "1.5": A extends CallAction<"1.5", Role, "soap"> ? ResponseOf<"1.5", A, "soap"> : never;
  readonly "1.6": A extends CallAction<"1.6", Role, "soap"> ? ResponseOf<"1.6", A, "soap"> : never;
};

export interface SoapRequestOptions<
  V extends SoapVersion,
  S extends Role,
  A extends ActionOf<V, S>,
> {
  /** The role that sends the request: its peer's service is the one called. */
  readonly sender: S;
  readonly action: A;
  readonly chargeBoxIdentity: string;
  readonly payload: SoapRequests<A>[V];
  readonly addressing: SoapRequestAddressing;
}

export interface SoapResponseOptions<
  V extends SoapVersion,
  S extends Role,
  A extends ActionOf<V, S>,
> {
  /** The role that sent the request answered. */
  readonly requester: S;
  readonly action: A;
  readonly payload: SoapResponses<A>[V];
  readonly addressing: SoapReplyAddressing;
}

export interface SoapFaultOptions {
  readonly code: SoapFaultCode;
  readonly subcodes?: readonly SoapQName[];
  /**
   * The `Reason/Text`, which the peer reads and may log: what the application
   * chose to tell it, as the description of a `callError`. Never put a secret in
   * it, nor what the peer sent or an error says without having chosen it. The
   * diagnostics of the SDK never go in it: its own Faults have constant reasons.
   */
  readonly reason: string;
  /** Default `en`. */
  readonly lang?: string;
  /** Present when the fault answers a request whose `MessageID` was read. */
  readonly addressing?: SoapReplyAddressing;
  /**
   * The `Action` of a fault that answers a request: {@link WSA_FAULT_ACTION} by
   * default, {@link WSA_ADDRESSING_FAULT_ACTION} for a fault WS-Addressing defines.
   */
  readonly action?: typeof WSA_FAULT_ACTION | typeof WSA_ADDRESSING_FAULT_ACTION;
  /**
   * The action a `wsa:ActionNotSupported` fault reports, written as the
   * `wsa:ProblemAction` detail (WS-Addressing 1.0 SOAP Binding §6.4.1).
   */
  readonly problemAction?: string;
}

/**
 * Why a message could not be written: a programmer's input the codec refuses.
 * Whatever the encoder writes, `decodeSoap` reads back in the receiving role,
 * within the default limits.
 */
export interface SoapEncodeFailure {
  readonly reason: "unknown-action" | "invalid-payload" | "invalid-text" | "invalid-addressing";
  /**
   * JSON Pointer to the payload member refused, `""` for the root, or the name
   * of the header refused.
   */
  readonly path?: string;
  /**
   * The XSD constraint an `invalid-payload` or `invalid-text` member breaks, as
   * `validateSoapPayload` names it: `element` for a member the type does not have,
   * `minOccurs` for a required one absent or an empty required list, `type` for a
   * value outside its type (text XML cannot carry included), `fractionDigits`.
   */
  readonly constraint?: SoapConstraint;
}

export type SoapDecodeRefusal =
  | XmlRefusal
  | "not-an-envelope"
  | "version-mismatch"
  | "header-not-understood"
  | "invalid-header"
  | "unsupported-header"
  | "unsupported-encoding"
  | "unknown-operation"
  | "action-mismatch"
  | "invalid-body"
  | "invalid-fault";

/**
 * Why a message was refused, and the Fault code a receiver owes the sender for
 * it (SOAP 1.2 Part 1 §5.4.6, §5.4.8). The failure names where, never a value
 * of the message.
 */
export interface SoapDecodeFailure {
  readonly reason: SoapDecodeRefusal;
  readonly faultCode: SoapFaultCode;
  /** The header block or JSON Pointer of the payload refused, when there is one. */
  readonly path?: string;
  /**
   * With the `reply` option only: the `MessageID` and `Action` of a refused
   * message, when its headers could be read: what the Fault owed relates to, and the `wsa:ProblemAction` of an
   * `unknown-operation`. Peer values, for addressing that Fault only: never put
   * them in an event, an error or a log.
   */
  readonly reply?: { readonly messageId?: string; readonly action?: string };
}

export interface SoapRequestHeaders {
  readonly action: string;
  readonly messageId: string;
  readonly to?: string;
  readonly from?: string;
  readonly replyTo?: string;
  readonly faultTo?: string;
}

export interface SoapReplyHeaders {
  readonly action: string;
  readonly relatesTo: string;
  readonly messageId?: string;
  readonly to?: string;
}

/**
 * A message read. The payload is the JSON value of the body, in the sequence,
 * occurrences and primitive types of the WSDL, but not checked against the
 * facets of its simple types: hand it to `validateSoapPayload` before using it.
 */
export type SoapMessage =
  | {
      readonly kind: "request";
      readonly action: string;
      readonly sender: Role;
      readonly chargeBoxIdentity: string;
      readonly addressing: SoapRequestHeaders;
      readonly payload: unknown;
    }
  | {
      readonly kind: "response";
      readonly action: string;
      readonly addressing: SoapReplyHeaders;
      readonly payload: unknown;
    }
  | {
      readonly kind: "fault";
      readonly addressing: Partial<SoapReplyHeaders>;
      readonly fault: SoapFault;
    };

export interface SoapDecodeOptions {
  /**
   * The role of the endpoint that reads: it reads requests for its own service
   * and responses of its peer's.
   */
  readonly role: Role;
  readonly limits?: SoapLimits;
  /**
   * Gives a failure the `reply` its Fault is addressed with: off by default, so
   * that a failure names no value of the message unless the caller asks.
   */
  readonly reply?: boolean;
  /**
   * More actions a Fault may be addressed with, besides the two WS-Addressing
   * fault actions. None by default; the channel's `cxfFaults` gives one.
   */
  readonly faultActions?: readonly string[];
}

const peerOf = (role: Role): Role => (role === "station" ? "csms" : "station");
const fail = <E>(error: E): { readonly ok: false; readonly error: E } => ({ ok: false, error });

// ---------------------------------------------------------------- encoding

/** Writes a request of `sender` to its peer's service. */
export function encodeSoapRequest<V extends SoapVersion, S extends Role, A extends ActionOf<V, S>>(
  dialect: SoapDialect<V>,
  options: SoapRequestOptions<V, S, A>,
): Result<string, SoapEncodeFailure> {
  return writeRequest(dialect, options, false);
}

/**
 * `encodeSoapRequest`, for the channel. `relaxed`: a required element the
 * payload lacks, or whose list is empty, is left out instead of refused.
 */
export function writeRequest<V extends SoapVersion, S extends Role, A extends ActionOf<V, S>>(
  dialect: SoapDialect<V>,
  options: SoapRequestOptions<V, S, A>,
  relaxed: boolean,
): Result<string, SoapEncodeFailure> {
  const service = dialect.services[peerOf(options.sender)];
  const operation = Object.hasOwn(service.operations, options.action)
    ? service.operations[options.action]
    : undefined;
  if (operation === undefined) return fail({ reason: "unknown-action" });
  const { addressing } = options;
  const invalid = checkAddressing([
    ["MessageID", addressing.messageId, true],
    ["To", addressing.to, true],
    ["From", addressing.from, false],
    ["ReplyTo", addressing.replyTo, false],
    ["FaultTo", addressing.faultTo, false],
  ]);
  if (invalid !== undefined) return invalid;
  if (typeof options.chargeBoxIdentity !== "string") {
    return fail({ reason: "invalid-addressing", path: "chargeBoxIdentity" });
  }
  const headers = [
    element("o:chargeBoxIdentity", options.chargeBoxIdentity),
    wsa("Action", operation.request.action),
    wsa("MessageID", addressing.messageId),
    ...(addressing.from === undefined ? [] : [address("From", addressing.from)]),
    address("ReplyTo", addressing.replyTo ?? WSA_ANONYMOUS),
    ...(addressing.faultTo === undefined ? [] : [address("FaultTo", addressing.faultTo)]),
    wsa("To", addressing.to),
  ];
  return envelope(
    service,
    headers,
    operation.request.element,
    operation.request.type,
    options.payload,
    relaxed,
  );
}

/** Writes the response to a request of `requester`. */
export function encodeSoapResponse<V extends SoapVersion, S extends Role, A extends ActionOf<V, S>>(
  dialect: SoapDialect<V>,
  options: SoapResponseOptions<V, S, A>,
): Result<string, SoapEncodeFailure> {
  return writeResponse(dialect, options, false);
}

/** `encodeSoapResponse`, for the channel: `relaxed` as in `writeRequest`. */
export function writeResponse<V extends SoapVersion, S extends Role, A extends ActionOf<V, S>>(
  dialect: SoapDialect<V>,
  options: SoapResponseOptions<V, S, A>,
  relaxed: boolean,
): Result<string, SoapEncodeFailure> {
  const service = dialect.services[peerOf(options.requester)];
  const operation = Object.hasOwn(service.operations, options.action)
    ? service.operations[options.action]
    : undefined;
  if (operation === undefined) return fail({ reason: "unknown-action" });
  const invalid = checkReplyAddressing(options.addressing);
  if (invalid !== undefined) return invalid;
  const headers = [wsa("Action", operation.response.action), ...replyHeaders(options.addressing)];
  return envelope(
    service,
    headers,
    operation.response.element,
    operation.response.type,
    options.payload,
    relaxed,
  );
}

/** Writes a SOAP 1.2 Fault, with its WS-Addressing headers when it answers a request. */
export function encodeSoapFault(options: SoapFaultOptions): Result<string, SoapEncodeFailure> {
  if (!FAULT_CODES.includes(options.code)) return fail({ reason: "invalid-text" });
  const action = options.action ?? WSA_FAULT_ACTION;
  if (action !== WSA_FAULT_ACTION && action !== WSA_ADDRESSING_FAULT_ACTION) {
    return fail({ reason: "invalid-addressing", path: "Action" });
  }
  const lang = options.lang ?? "en";
  const subcodes = options.subcodes ?? [];
  if (options.addressing !== undefined) {
    const invalid = checkReplyAddressing(options.addressing);
    if (invalid !== undefined) return invalid;
  }
  if (options.problemAction !== undefined) {
    const invalid = checkAddressing([["ProblemAction", options.problemAction, true]]);
    if (invalid !== undefined) return invalid;
  }
  // xsd:language, as SOAP 1.2 Part 1 §5.4.2.1 types xml:lang.
  if (typeof lang !== "string" || !/^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/.test(lang)) {
    return fail({ reason: "invalid-text" });
  }
  // An index, not `flatMap`, which skips them: a hole of a sparse array is a
  // missing subcode.
  if (!Array.isArray(subcodes)) return fail({ reason: "invalid-text" });
  for (let index = 0; index < subcodes.length; index += 1) {
    if (!(index in subcodes)) return fail({ reason: "invalid-text" });
  }
  const parts = [
    options.reason,
    lang,
    ...subcodes.flatMap(({ namespace, local }) => [namespace, local]),
  ];
  if (!parts.every((part) => typeof part === "string" && isXmlText(part))) {
    return fail({ reason: "invalid-text" });
  }
  // An NCName, in a namespace a prefix can be bound to (Namespaces in XML 1.0 §3).
  if (
    !subcodes.every(
      ({ namespace, local }) =>
        /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(local) &&
        namespace !== "" &&
        namespace !== "http://www.w3.org/XML/1998/namespace" &&
        namespace !== "http://www.w3.org/2000/xmlns/",
    )
  ) {
    return fail({ reason: "invalid-text" });
  }
  let code = `<s:Value>s:${options.code}</s:Value>`;
  const nested = subcodes.reduceRight(
    (inner, { namespace, local }, index) =>
      `<s:Subcode><s:Value xmlns:f${index}="${escapeXml(namespace)}">f${index}:${local}</s:Value>${inner}</s:Subcode>`,
    "",
  );
  code += nested;
  const headers =
    options.addressing === undefined
      ? []
      : [wsa("Action", action), ...replyHeaders(options.addressing)];
  return {
    ok: true,
    value:
      `<s:Envelope xmlns:s="${SOAP12_NAMESPACE}" xmlns:a="${WSA_NAMESPACE}">` +
      (headers.length === 0 ? "" : `<s:Header>${headers.join("")}</s:Header>`) +
      `<s:Body><s:Fault><s:Code>${code}</s:Code><s:Reason>` +
      `<s:Text xml:lang="${escapeXml(lang)}">${escapeXml(options.reason)}</s:Text>` +
      `</s:Reason>` +
      (options.problemAction === undefined
        ? ""
        : `<s:Detail><a:ProblemAction><a:Action>${escapeXml(options.problemAction)}</a:Action></a:ProblemAction></s:Detail>`) +
      `</s:Fault></s:Body></s:Envelope>`,
  };
}

/** The HTTP `Content-Type` of a message with this action (RFC 3902). */
export function soapContentType(action: string): string {
  return `application/soap+xml; charset=utf-8; action="${action.replace(/["\\]/g, "\\$&")}"`;
}

/**
 * The first header value the decoder would not read back as given: not a
 * string, not XML text, empty, or not already collapsed as an `xsd:anyURI`.
 */
function checkAddressing(
  entries: readonly (readonly [string, unknown, boolean])[],
): { readonly ok: false; readonly error: SoapEncodeFailure } | undefined {
  for (const [path, value, required] of entries) {
    if (value === undefined && !required) continue;
    if (
      typeof value !== "string" ||
      !isXmlText(value) ||
      value === "" ||
      collapse(value) !== value
    ) {
      return fail({ reason: "invalid-addressing", path });
    }
  }
  return undefined;
}

const checkReplyAddressing = (addressing: SoapReplyAddressing) =>
  checkAddressing([
    ["MessageID", addressing.messageId, false],
    ["RelatesTo", addressing.relatesTo, true],
    ["To", addressing.to, false],
  ]);

function replyHeaders(addressing: SoapReplyAddressing): string[] {
  return [
    ...(addressing.messageId === undefined ? [] : [wsa("MessageID", addressing.messageId)]),
    wsa("RelatesTo", addressing.relatesTo),
    ...(addressing.to === undefined ? [] : [wsa("To", addressing.to)]),
  ];
}

const element = (name: string, text: string) => `<${name}>${escapeXml(text)}</${name}>`;
const wsa = (name: string, text: string) =>
  `<a:${name} s:mustUnderstand="true">${escapeXml(text)}</a:${name}>`;
const address = (name: string, text: string) =>
  `<a:${name}><a:Address>${escapeXml(text)}</a:Address></a:${name}>`;

class EncodeError {
  constructor(
    readonly reason: SoapEncodeFailure["reason"],
    readonly path: string,
    readonly constraint: SoapConstraint,
  ) {}
}

function envelope(
  service: SoapService,
  headers: readonly string[],
  name: string,
  type: string,
  payload: unknown,
  relaxed: boolean,
): Result<string, SoapEncodeFailure> {
  const texts = headers.join("");
  if (!isXmlText(texts)) return fail({ reason: "invalid-text" });
  let body: string;
  try {
    body = writeComplex(service, name, type, payload, "", relaxed);
  } catch (error) {
    if (error instanceof EncodeError) {
      const { reason, path, constraint } = error;
      return fail({ reason, path, constraint });
    }
    throw error;
  }
  return {
    ok: true,
    value:
      `<s:Envelope xmlns:s="${SOAP12_NAMESPACE}" xmlns:a="${WSA_NAMESPACE}" xmlns:o="${escapeXml(service.namespace)}">` +
      `<s:Header>${texts}</s:Header><s:Body>${body}</s:Body></s:Envelope>`,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const pointer = (path: string, token: string | number) =>
  `${path}/${String(token).replace(/~/g, "~0").replace(/\//g, "~1")}`;

function writeComplex(
  service: SoapService,
  name: string,
  type: string,
  value: unknown,
  path: string,
  relaxed: boolean,
): string {
  const fields = service.types[type]!;
  if (!isRecord(value)) throw new EncodeError("invalid-payload", path, "type");
  for (const key of Object.keys(value)) {
    if (!fields.some((field) => field.name === key)) {
      throw new EncodeError("invalid-payload", pointer(path, key), "element");
    }
  }
  // Never relaxed: its one required field is its text, whose absence XML cannot tell from "".
  if (fields.some((field) => field.text)) return writeSimpleContent(fields, name, value, path);
  let content = "";
  for (const field of fields) {
    const member = Object.hasOwn(value, field.name) ? value[field.name] : undefined;
    const at = pointer(path, field.name);
    if (member === undefined) {
      if (field.optional || relaxed) continue;
      throw new EncodeError("invalid-payload", at, "minOccurs");
    }
    if (field.list) {
      if (!Array.isArray(member)) throw new EncodeError("invalid-payload", at, "type");
      if (member.length === 0 && !field.optional && !relaxed) {
        throw new EncodeError("invalid-payload", at, "minOccurs");
      }
      // An index, not `forEach`: a hole of a sparse array is a missing item.
      for (let index = 0; index < member.length; index += 1) {
        content += writeField(service, field, member[index], pointer(at, index), relaxed);
      }
    } else if (Array.isArray(member)) {
      throw new EncodeError("invalid-payload", at, "maxOccurs");
    } else content += writeField(service, field, member, at, relaxed);
  }
  return `<o:${name}>${content}</o:${name}>`;
}

/**
 * A type of character content with attributes: the text field is the content,
 * every other field an unqualified attribute (the WSDLs set no
 * attributeFormDefault), in the order of the dialect.
 */
function writeSimpleContent(
  fields: readonly SoapField[],
  name: string,
  value: Record<string, unknown>,
  path: string,
): string {
  let attributes = "";
  let content = "";
  for (const field of fields) {
    const member = Object.hasOwn(value, field.name) ? value[field.name] : undefined;
    const at = pointer(path, field.name);
    if (member === undefined) {
      if (field.optional) continue;
      throw new EncodeError("invalid-payload", at, "minOccurs");
    }
    const text = writeText(field, member, at);
    // escapeXml writes a quote, a tab or a line break as a reference, which
    // attribute-value normalization keeps.
    if (field.text) content = escapeXml(text);
    else attributes += ` ${field.name}="${escapeXml(text)}"`;
  }
  return `<o:${name}${attributes}>${content}</o:${name}>`;
}

function writeField(
  service: SoapService,
  field: SoapField,
  value: unknown,
  path: string,
  relaxed: boolean,
): string {
  if (Object.hasOwn(service.types, field.type)) {
    return writeComplex(service, field.name, field.type, value, path, relaxed);
  }
  return element(`o:${field.name}`, writeText(field, value, path));
}

/** The lexical form of a primitive field's value, or why it has none. */
function writeText(field: SoapField, value: unknown, path: string): string {
  const text = writePrimitive(field.type, value);
  if (text === undefined) throw new EncodeError("invalid-payload", path, "type");
  if (!isXmlText(text)) throw new EncodeError("invalid-text", path, "type");
  // The decoder decides fractionDigits on the text: written past it, it would not read back.
  if (field.fractionDigits !== undefined && fractionDigitsOf(text) > field.fractionDigits) {
    throw new EncodeError("invalid-payload", path, "fractionDigits");
  }
  return text;
}

// `type` is a primitive of the dialect: the generator admits no other.
function writePrimitive(type: string, value: unknown): string | undefined {
  if (type === "string") return typeof value === "string" ? value : undefined;
  // An xsd:anyURI collapses its white space: only a collapsed one reads back as given.
  if (type === "anyURI") {
    return typeof value === "string" && collapse(value) === value && isAnyUri(value)
      ? value
      : undefined;
  }
  if (type === "dateTime") {
    return typeof value === "string" && isDateTime(value) ? value : undefined;
  }
  if (type === "integer") {
    return Number.isInteger(value) && isInt32(value as number) ? String(value) : undefined;
  }
  if (type === "decimal") {
    return typeof value === "number" && Number.isFinite(value) ? plainDecimal(value) : undefined;
  }
  return typeof value === "boolean" ? String(value) : undefined;
}

// ---------------------------------------------------------------- decoding

class DecodeError {
  reply?: { messageId?: string; action?: string } | undefined;
  constructor(
    readonly reason: SoapDecodeRefusal,
    readonly faultCode: SoapFaultCode,
    readonly path?: string,
  ) {}
}

const refuse = (reason: SoapDecodeRefusal, path?: string, faultCode: SoapFaultCode = "Sender") =>
  new DecodeError(reason, faultCode, path);

/**
 * Reads a SOAP 1.2 message of the dialect: a request for the service of
 * `options.role`, a response of its peer's service, or a Fault. Never throws on
 * the message; a limit that is not a positive integer is a `TypeError`.
 */
export function decodeSoap(
  dialect: SoapDialect,
  text: string,
  options: SoapDecodeOptions,
): Result<SoapMessage, SoapDecodeFailure> {
  return readSoap(dialect, text, options, false);
}

/**
 * `decodeSoap`, for the channel. `relaxed`: a required element that is absent is
 * left out of the payload instead of refused, to read back what `writeRequest` wrote.
 */
export function readSoap(
  dialect: SoapDialect,
  text: string,
  options: SoapDecodeOptions,
  relaxed: boolean,
): Result<SoapMessage, SoapDecodeFailure> {
  const limits = { ...DEFAULT_LIMITS };
  for (const name of Object.keys(DEFAULT_LIMITS) as (keyof typeof DEFAULT_LIMITS)[]) {
    const limit = options.limits?.[name] ?? DEFAULT_LIMITS[name];
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new TypeError(`${name} must be a positive integer`);
    }
    (limits as Record<string, number>)[name] = limit;
  }
  if (options.role !== "csms" && options.role !== "station") {
    throw new TypeError('role must be "csms" or "station"');
  }
  const faultActions = options.faultActions === undefined ? [] : options.faultActions;
  if (!Array.isArray(faultActions) || !faultActions.every((a) => typeof a === "string")) {
    throw new TypeError("faultActions must be an array of strings");
  }
  if (typeof text !== "string") throw new TypeError("A message is a string");
  const read = readXml(text, limits);
  if (!read.ok) return fail({ reason: read.error, faultCode: "Sender" });
  try {
    return {
      ok: true,
      value: decodeEnvelope(dialect, read.value, options.role, faultActions, relaxed),
    };
  } catch (error) {
    if (!(error instanceof DecodeError)) throw error;
    return fail({
      reason: error.reason,
      faultCode: error.faultCode,
      ...(error.path === undefined ? {} : { path: error.path }),
      ...(options.reply === true && error.reply !== undefined && { reply: error.reply }),
    });
  }
}

const isWhitespace = (text: string) => /^[ \t\r\n]*$/.test(text);
const SOAP_ATTRIBUTE = (local: string) => `{${SOAP12_NAMESPACE}}${local}`;

function decodeEnvelope(
  dialect: SoapDialect,
  root: XmlElement,
  role: Role,
  faultActions: readonly string[],
  relaxed: boolean,
): SoapMessage {
  if (root.local === "Envelope" && root.uri === SOAP11_NAMESPACE) {
    throw refuse("version-mismatch", undefined, "VersionMismatch");
  }
  if (root.local !== "Envelope" || root.uri !== SOAP12_NAMESPACE) {
    throw refuse(
      root.local === "Envelope" ? "version-mismatch" : "not-an-envelope",
      undefined,
      root.local === "Envelope" ? "VersionMismatch" : "Sender",
    );
  }
  if (!isWhitespace(root.text)) throw refuse("not-an-envelope");
  checkEnvelopeAttributes(root);
  const parts = root.children;
  const [first, second] = parts;
  const header = first?.uri === SOAP12_NAMESPACE && first.local === "Header" ? first : undefined;
  const body = header === undefined ? first : second;
  if (
    body === undefined ||
    body.uri !== SOAP12_NAMESPACE ||
    body.local !== "Body" ||
    parts.length !== (header === undefined ? 1 : 2) ||
    !isWhitespace(body.text) ||
    (header !== undefined && !isWhitespace(header.text))
  ) {
    throw refuse("not-an-envelope");
  }
  if (header !== undefined) checkEnvelopeAttributes(header);
  try {
    return decodeBody(dialect, header, body, role, faultActions, relaxed);
  } catch (error) {
    if (error instanceof DecodeError) error.reply = replyOf(header, dialect.services[role]);
    throw error;
  }
}

/** The `MessageID` and `Action` of a refused message, if its headers read; else none. */
function replyOf(
  header: XmlElement | undefined,
  own: SoapService,
): { messageId?: string; action?: string } | undefined {
  try {
    const { messageId, action } = readHeaders(header, new Set([own.namespace]));
    if (messageId === undefined && action === undefined) return undefined;
    return {
      ...(messageId === undefined ? {} : { messageId }),
      ...(action === undefined ? {} : { action }),
    };
  } catch {
    return undefined;
  }
}

function decodeBody(
  dialect: SoapDialect,
  header: XmlElement | undefined,
  body: XmlElement,
  role: Role,
  faultActions: readonly string[],
  relaxed: boolean,
): SoapMessage {
  checkEnvelopeAttributes(body);
  const [content, ...extra] = body.children;
  if (content === undefined || extra.length > 0) throw refuse("not-an-envelope");
  // Document-literal only: the WSDLs name no encoding (SOAP 1.2 Part 1 §5.1.1).
  if (content.attributes.has(SOAP_ATTRIBUTE("encodingStyle"))) {
    throw refuse("unsupported-encoding", undefined, "DataEncodingUnknown");
  }

  if (content.uri === SOAP12_NAMESPACE && content.local === "Fault") {
    const headers = readHeaders(header, new Set());
    // A SOAP fault, or a fault of WS-Addressing's own: the WSDLs declare none.
    if (
      headers.action !== undefined &&
      headers.action !== WSA_FAULT_ACTION &&
      headers.action !== WSA_ADDRESSING_FAULT_ACTION &&
      !faultActions.includes(headers.action)
    ) {
      throw refuse("action-mismatch", "Action");
    }
    return {
      kind: "fault",
      addressing: {
        ...(headers.action === undefined ? {} : { action: headers.action }),
        ...(headers.relatesTo === undefined ? {} : { relatesTo: headers.relatesTo }),
        ...(headers.messageId === undefined ? {} : { messageId: headers.messageId }),
        ...(headers.to === undefined ? {} : { to: headers.to }),
      },
      fault: readFault(content),
    };
  }

  const own = dialect.services[role];
  const peer = dialect.services[peerOf(role)];
  const request = findShape(own, content, "request");
  const response = request === undefined ? findShape(peer, content, "response") : undefined;
  const found = request ?? response;
  if (found === undefined) throw refuse("unknown-operation");
  const service = request === undefined ? peer : own;
  const headers = readHeaders(header, request === undefined ? new Set() : new Set([own.namespace]));
  if (headers.action === undefined) throw refuse("invalid-header", "Action");
  if (
    headers.action !== found.shape.action &&
    !(response !== undefined && found.shape.alternateActions?.includes(headers.action) === true)
  ) {
    throw refuse("action-mismatch", "Action");
  }
  const payload = readComplex(service, content, found.shape.type, "", relaxed);
  if (request !== undefined) {
    if (headers.messageId === undefined) throw refuse("invalid-header", "MessageID");
    if (headers.chargeBoxIdentity === undefined)
      throw refuse("invalid-header", "chargeBoxIdentity");
    return {
      kind: "request",
      action: found.action,
      sender: peerOf(role),
      chargeBoxIdentity: headers.chargeBoxIdentity,
      addressing: {
        action: headers.action,
        messageId: headers.messageId,
        ...(headers.to === undefined ? {} : { to: headers.to }),
        ...(headers.from === undefined ? {} : { from: headers.from }),
        ...(headers.replyTo === undefined ? {} : { replyTo: headers.replyTo }),
        ...(headers.faultTo === undefined ? {} : { faultTo: headers.faultTo }),
      },
      payload,
    };
  }
  if (headers.relatesTo === undefined) throw refuse("invalid-header", "RelatesTo");
  return {
    kind: "response",
    action: found.action,
    addressing: {
      action: headers.action,
      relatesTo: headers.relatesTo,
      ...(headers.messageId === undefined ? {} : { messageId: headers.messageId }),
      ...(headers.to === undefined ? {} : { to: headers.to }),
    },
    payload,
  };
}

function findShape(service: SoapService, content: XmlElement, kind: "request" | "response") {
  if (content.uri !== service.namespace) return undefined;
  for (const [action, operation] of Object.entries(service.operations)) {
    if (operation[kind].element === content.local) return { action, shape: operation[kind] };
  }
  return undefined;
}

interface Headers {
  action?: string;
  messageId?: string;
  relatesTo?: string;
  to?: string;
  from?: string;
  replyTo?: string;
  faultTo?: string;
  chargeBoxIdentity?: string;
}

const ADDRESS_HEADERS = new Set(["From", "ReplyTo", "FaultTo"]);
const TEXT_HEADERS = new Set(["Action", "MessageID", "RelatesTo", "To"]);

/**
 * Envelope, Header and Body take namespace-qualified attributes only, and never
 * `encodingStyle` (SOAP 1.2 Part 1 §5.1, §5.2, §5.3).
 */
function checkEnvelopeAttributes(element: XmlElement): void {
  for (const key of element.attributes.keys()) {
    if (!key.startsWith("{") || key === SOAP_ATTRIBUTE("encodingStyle")) {
      throw refuse("not-an-envelope");
    }
  }
}

/** An `xsd:boolean` attribute of SOAP: absent is false, any other lexical form is refused. */
function soapBoolean(block: XmlElement, local: string): boolean {
  const value = block.attributes.get(SOAP_ATTRIBUTE(local));
  if (value === undefined) return false;
  const read = readBoolean(collapse(value));
  if (read === undefined) throw refuse("invalid-header", block.local);
  return read;
}

/**
 * Whether a header block is for this node (SOAP 1.2 Part 1 §2.2, §5.2.2): no
 * `role` is the ultimate receiver; `next` and `ultimateReceiver` are the roles
 * an OCPP-S endpoint plays, and any other, `none` included, is not one of them.
 */
function targetsThisNode(block: XmlElement): boolean {
  const role = block.attributes.get(SOAP_ATTRIBUTE("role"));
  if (role === undefined) return true;
  const value = collapse(role);
  return value === ROLE_NEXT || value === ROLE_ULTIMATE;
}

/**
 * Reads the header blocks, under SOAP 1.2 Part 1 §2.6 for the subset OCPP-S
 * needs. A block must be namespace qualified, and its `mustUnderstand` and
 * `relay` a boolean. A block targeted at another role is not processed, even
 * one of the headers below. Of those targeted here, WS-Addressing's and
 * `chargeBoxIdentity` (of the namespaces in `identity`) are understood; any
 * other one marked `mustUnderstand` is refused with a MustUnderstand fault
 * (§5.2.3), and an unmarked one is ignored.
 */
function readHeaders(header: XmlElement | undefined, identity: ReadonlySet<string>): Headers {
  const headers: Headers = {};
  const seen = new Set<string>();
  for (const block of header?.children ?? []) {
    if (block.uri === "") throw refuse("invalid-header", block.local);
    const mustUnderstand = soapBoolean(block, "mustUnderstand");
    soapBoolean(block, "relay");
    if (!targetsThisNode(block)) continue;
    const understood =
      (block.uri === WSA_NAMESPACE &&
        (TEXT_HEADERS.has(block.local) || ADDRESS_HEADERS.has(block.local))) ||
      (identity.has(block.uri) && block.local === "chargeBoxIdentity");
    if (!understood) {
      if (mustUnderstand) throw refuse("header-not-understood", block.local, "MustUnderstand");
      continue;
    }
    if (block.attributes.has(SOAP_ATTRIBUTE("encodingStyle"))) {
      throw refuse("unsupported-encoding", block.local, "DataEncodingUnknown");
    }
    if (seen.has(block.local)) throw refuse("invalid-header", block.local);
    seen.add(block.local);
    if (block.local === "chargeBoxIdentity") {
      headers.chargeBoxIdentity = leafText(block, block.local);
      continue;
    }
    if (block.local === "RelatesTo") {
      const type = block.attributes.get("RelationshipType");
      if (type !== undefined && collapse(type) !== WSA_REPLY) {
        throw refuse("invalid-header", block.local);
      }
    }
    if (TEXT_HEADERS.has(block.local)) {
      const value = collapse(leafText(block, block.local));
      if (value === "") throw refuse("invalid-header", block.local);
      const key = (
        { Action: "action", MessageID: "messageId", RelatesTo: "relatesTo", To: "to" } as const
      )[block.local as "Action" | "MessageID" | "RelatesTo" | "To"];
      headers[key] = value;
      continue;
    }
    const value = readEndpointReference(block);
    if (block.local === "From") headers.from = value;
    else if (block.local === "ReplyTo") headers.replyTo = value;
    else headers.faultTo = value;
  }
  return headers;
}

/**
 * The address of an endpoint reference (WS-Addressing Core §2.2): `Address`,
 * then at most one `ReferenceParameters` and one `Metadata`, then extensions.
 * Reference parameters would have to be echoed as header blocks of the reply
 * (WS-Addressing SOAP Binding §2.3), which this codec does not write: an
 * endpoint reference that has any is refused rather than answered without.
 */
function readEndpointReference(block: XmlElement): string {
  const [inner, ...rest] = block.children;
  if (inner?.uri !== WSA_NAMESPACE || inner.local !== "Address" || !isWhitespace(block.text)) {
    throw refuse("invalid-header", block.local);
  }
  const order = ["ReferenceParameters", "Metadata"];
  let at = 0;
  for (const item of rest) {
    if (item.uri !== WSA_NAMESPACE) {
      at = order.length;
      continue;
    }
    const index = order.indexOf(item.local);
    if (index < at) throw refuse("invalid-header", block.local);
    at = index + 1;
    if (item.local === "ReferenceParameters" && item.children.length > 0) {
      throw refuse("unsupported-header", `${block.local}/ReferenceParameters`);
    }
  }
  const value = collapse(leafText(inner, block.local));
  if (value === "") throw refuse("invalid-header", block.local);
  return value;
}

function leafText(element: XmlElement, path: string): string {
  if (element.children.length > 0) throw refuse("invalid-header", path);
  return element.text;
}

/**
 * Reads a Fault under SOAP 1.2 Part 1 §5.4: `Code`, `Reason`, then at most one
 * each of `Node`, `Role` and `Detail`, in this order and nothing else; a `Code`
 * or `Subcode` is a `Value` and at most one `Subcode`; a `Reason` is one or
 * more `Text`, each with its `xml:lang`. `Detail` is not read.
 */
function readFault(fault: XmlElement): SoapFault {
  const invalid = () => refuse("invalid-fault");
  const soap = (element: XmlElement | undefined, local: string) =>
    element !== undefined && element.uri === SOAP12_NAMESPACE && element.local === local;
  const container = (element: XmlElement) => {
    if (!isWhitespace(element.text)) throw invalid();
    return element.children;
  };
  const leaf = (element: XmlElement) => {
    if (element.children.length > 0) throw invalid();
    return element.text;
  };
  const [codeElement, reasonElement, ...rest] = container(fault);
  if (!soap(codeElement, "Code") || !soap(reasonElement, "Reason")) throw invalid();
  let at = 0;
  const optional = ["Node", "Role", "Detail"];
  for (const item of rest) {
    const index = optional.findIndex((local) => soap(item, local));
    if (index < at) throw invalid();
    if (optional[index] !== "Detail") leaf(item);
    at = index + 1;
  }
  const value = (parent: XmlElement): { qname: SoapQName; sub?: XmlElement } => {
    const [item, sub, ...more] = container(parent);
    if (!soap(item, "Value") || more.length > 0) throw invalid();
    if (sub !== undefined && !soap(sub, "Subcode")) throw invalid();
    const text = collapse(leaf(item!));
    const colon = text.indexOf(":");
    const local = colon < 0 ? text : text.slice(colon + 1);
    const namespace = item!.namespaces.get(colon < 0 ? "" : text.slice(0, colon));
    if (namespace === undefined || namespace === "" || !/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(local)) {
      throw invalid();
    }
    return { qname: { namespace, local }, ...(sub === undefined ? {} : { sub }) };
  };
  const code = value(codeElement!);
  if (
    code.qname.namespace !== SOAP12_NAMESPACE ||
    !FAULT_CODES.includes(code.qname.local as SoapFaultCode)
  ) {
    throw invalid();
  }
  const subcodes: SoapQName[] = [];
  for (let sub = code.sub; sub !== undefined;) {
    const next = value(sub);
    subcodes.push(next.qname);
    sub = next.sub;
  }
  const reasons = container(reasonElement!).map((text) => {
    const lang = text.attributes.get("{http://www.w3.org/XML/1998/namespace}lang");
    if (!soap(text, "Text") || lang === undefined) throw invalid();
    return { lang, text: leaf(text) };
  });
  if (reasons.length === 0) throw invalid();
  return {
    code: code.qname.local as SoapFaultCode,
    subcodes,
    reasons,
    detail: rest.some((item) => soap(item, "Detail")),
  };
}

function readComplex(
  service: SoapService,
  element: XmlElement,
  type: string,
  path: string,
  relaxed: boolean,
) {
  const fields = service.types[type]!;
  if (fields.some((field) => field.text)) return readSimpleContent(fields, element, path);
  if (element.attributes.size > 0 || !isWhitespace(element.text)) {
    throw refuse("invalid-body", path);
  }
  const result: Record<string, unknown> = {};
  let at = 0;
  const children = element.children;
  for (const field of fields) {
    const items: unknown[] = [];
    while (at < children.length && children[at]!.local === field.name) {
      const child = children[at]!;
      const where = field.list
        ? pointer(pointer(path, field.name), items.length)
        : pointer(path, field.name);
      if (child.uri !== service.namespace) throw refuse("invalid-body", where);
      items.push(readField(service, field, child, where, relaxed));
      at += 1;
      if (!field.list && items.length > 1) throw refuse("invalid-body", pointer(path, field.name));
    }
    if (items.length === 0) {
      if (!field.optional && !relaxed) {
        throw refuse("invalid-body", pointer(path, field.name));
      }
      continue;
    }
    result[field.name] = field.list ? items : items[0];
  }
  if (at < children.length) throw refuse("invalid-body", path);
  return result;
}

/** Character content with attributes: unqualified attributes of the dialect only, no child. */
function readSimpleContent(fields: readonly SoapField[], element: XmlElement, path: string) {
  if (element.children.length > 0) throw refuse("invalid-body", path);
  for (const key of element.attributes.keys()) {
    // The element's path: the attribute's name is the peer's, never repeated.
    if (!fields.some((field) => field.attribute && field.name === key)) {
      throw refuse("invalid-body", path);
    }
  }
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const at = pointer(path, field.name);
    const text = field.text ? element.text : element.attributes.get(field.name);
    if (text === undefined) {
      if (!field.optional) throw refuse("invalid-body", at);
      continue;
    }
    const value = readPrimitive(field.type, text, field.fractionDigits);
    if (value === undefined) throw refuse("invalid-body", at);
    result[field.name] = value;
  }
  return result;
}

function readField(
  service: SoapService,
  field: SoapField,
  element: XmlElement,
  path: string,
  relaxed: boolean,
) {
  if (Object.hasOwn(service.types, field.type)) {
    return readComplex(service, element, field.type, path, relaxed);
  }
  if (element.children.length > 0 || element.attributes.size > 0) {
    throw refuse("invalid-body", path);
  }
  const value = readPrimitive(field.type, element.text, field.fractionDigits);
  if (value === undefined) throw refuse("invalid-body", path);
  return value;
}

// XSD Part 2 §3.2: every primitive but string collapses its whitespace.
function readPrimitive(
  type: string,
  text: string,
  fractionDigits?: number,
): string | number | boolean | undefined {
  if (type === "string") return text;
  const collapsed = collapse(text);
  if (type === "anyURI") return isAnyUri(collapsed) ? collapsed : undefined;
  if (type === "dateTime") return isDateTime(collapsed) ? collapsed : undefined;
  if (type === "integer") {
    if (!/^[+-]?[0-9]+$/.test(collapsed)) return undefined;
    const value = Number(collapsed);
    return isInt32(value) ? value + 0 : undefined;
  }
  if (type === "decimal") {
    if (!/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(collapsed)) return undefined;
    // Decided on the text, before Number reads it: the number may round digits away.
    if (fractionDigits !== undefined && fractionDigitsOf(collapsed) > fractionDigits) {
      return undefined;
    }
    const value = Number(collapsed);
    return Number.isFinite(value) ? value + 0 : undefined;
  }
  return readBoolean(collapsed);
}

/** The four lexical forms of `xsd:boolean` (XML Schema Part 2 §3.2.2.1), and nothing else. */
function readBoolean(collapsed: string): boolean | undefined {
  switch (collapsed) {
    case "true":
    case "1":
      return true;
    case "false":
    case "0":
      return false;
    default:
      return undefined;
  }
}

/** Whether `reply` answers the request whose headers are `request`. */
export function isReplyTo(
  request: Pick<SoapRequestAddressing, "messageId">,
  reply: SoapMessage,
): boolean {
  return reply.kind !== "request" && reply.addressing.relatesTo === request.messageId;
}
