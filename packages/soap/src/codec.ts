import type {
  ActionRole,
  CallAction,
  RequestOf,
  ResponseOf,
  Result,
  Role,
} from "@open-ocpp-stack/ocpp-ts/model";
import type { SoapDialect, SoapField, SoapService, SoapVersion } from "./dialect.js";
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

/** Bounds on a message the codec reads, checked before it is parsed. */
export interface SoapLimits {
  /** UTF-8 bytes of the whole message. Default 262,144. */
  readonly maxBytes?: number;
  /** Element nesting, the envelope counting 1. Default 32. */
  readonly maxDepth?: number;
}

const DEFAULT_MAX_BYTES = 262_144;
const DEFAULT_MAX_DEPTH = 32;

/** The WS-Addressing headers of a request. */
export interface SoapRequestAddressing {
  readonly messageId: string;
  /** The address of the service called. */
  readonly to: string;
  /** The sender's address: for a station, the endpoint of its own service. */
  readonly from?: string;
  /** Where the response goes. Default: the anonymous address. */
  readonly replyTo?: string;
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

/** The actions `S` may call on SOAP. Only 1.6 has a dialect yet. */
type ActionOf<_V extends SoapVersion, S extends Role> = CallAction<"1.6", S, "soap">;
type Json<A> = A & CallAction<"1.6", ActionRole>;

export interface SoapRequestOptions<
  V extends SoapVersion,
  S extends Role,
  A extends ActionOf<V, S>,
> {
  /** The role that sends the request: its peer's service is the one called. */
  readonly sender: S;
  readonly action: A;
  readonly chargeBoxIdentity: string;
  readonly payload: RequestOf<"1.6", Json<A>>;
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
  readonly payload: ResponseOf<"1.6", Json<A>>;
  readonly addressing: SoapReplyAddressing;
}

export interface SoapFaultOptions {
  readonly code: SoapFaultCode;
  readonly subcodes?: readonly SoapQName[];
  /** The `Reason/Text`. Never put a value the peer sent in it. */
  readonly reason: string;
  /** Default `en`. */
  readonly lang?: string;
  /** Present when the fault answers a request whose `MessageID` was read. */
  readonly addressing?: SoapReplyAddressing;
}

/** Why a message could not be written: a programmer's input the codec refuses. */
export interface SoapEncodeFailure {
  readonly reason: "unknown-action" | "invalid-payload" | "invalid-text";
  /** JSON Pointer to the payload member refused, `""` for the root. */
  readonly path?: string;
}

export type SoapDecodeRefusal =
  | XmlRefusal
  | "not-an-envelope"
  | "version-mismatch"
  | "header-not-understood"
  | "invalid-header"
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
}

export interface SoapRequestHeaders {
  readonly action: string;
  readonly messageId: string;
  readonly to?: string;
  readonly from?: string;
  readonly replyTo?: string;
}

export interface SoapReplyHeaders {
  readonly action: string;
  readonly relatesTo: string;
  readonly messageId?: string;
  readonly to?: string;
}

/**
 * A message read. The payload is the JSON value of the body, typed by the
 * WSDL's XSD types but not validated against the JSON schemas of its version:
 * hand it to a validator of `/validation/v16` before using it.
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
}

const peerOf = (role: Role): Role => (role === "station" ? "csms" : "station");
const fail = <E>(error: E): { readonly ok: false; readonly error: E } => ({ ok: false, error });

// ---------------------------------------------------------------- encoding

/** Writes a request of `sender` to its peer's service. */
export function encodeSoapRequest<V extends SoapVersion, S extends Role, A extends ActionOf<V, S>>(
  dialect: SoapDialect<V>,
  options: SoapRequestOptions<V, S, A>,
): Result<string, SoapEncodeFailure> {
  const service = dialect.services[peerOf(options.sender)];
  const operation = Object.hasOwn(service.operations, options.action)
    ? service.operations[options.action]
    : undefined;
  if (operation === undefined) return fail({ reason: "unknown-action" });
  const { addressing } = options;
  const headers = [
    element("o:chargeBoxIdentity", options.chargeBoxIdentity),
    wsa("Action", operation.request.action),
    wsa("MessageID", addressing.messageId),
    ...(addressing.from === undefined ? [] : [address("From", addressing.from)]),
    address("ReplyTo", addressing.replyTo ?? WSA_ANONYMOUS),
    wsa("To", addressing.to),
  ];
  return envelope(
    service,
    headers,
    operation.request.element,
    operation.request.type,
    options.payload,
  );
}

/** Writes the response to a request of `requester`. */
export function encodeSoapResponse<V extends SoapVersion, S extends Role, A extends ActionOf<V, S>>(
  dialect: SoapDialect<V>,
  options: SoapResponseOptions<V, S, A>,
): Result<string, SoapEncodeFailure> {
  const service = dialect.services[peerOf(options.requester)];
  const operation = Object.hasOwn(service.operations, options.action)
    ? service.operations[options.action]
    : undefined;
  if (operation === undefined) return fail({ reason: "unknown-action" });
  const headers = [wsa("Action", operation.response.action), ...replyHeaders(options.addressing)];
  return envelope(
    service,
    headers,
    operation.response.element,
    operation.response.type,
    options.payload,
  );
}

/** Writes a SOAP 1.2 Fault, with its WS-Addressing headers when it answers a request. */
export function encodeSoapFault(options: SoapFaultOptions): Result<string, SoapEncodeFailure> {
  if (!FAULT_CODES.includes(options.code)) return fail({ reason: "invalid-text" });
  const lang = options.lang ?? "en";
  const subcodes = options.subcodes ?? [];
  const parts = [
    options.reason,
    lang,
    ...subcodes.flatMap(({ namespace, local }) => [namespace, local]),
  ];
  if (!parts.every((part) => typeof part === "string" && isXmlText(part))) {
    return fail({ reason: "invalid-text" });
  }
  if (!subcodes.every(({ local }) => /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(local))) {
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
      : [wsa("Action", WSA_FAULT_ACTION), ...replyHeaders(options.addressing)];
  return {
    ok: true,
    value:
      `<s:Envelope xmlns:s="${SOAP12_NAMESPACE}" xmlns:a="${WSA_NAMESPACE}">` +
      (headers.length === 0 ? "" : `<s:Header>${headers.join("")}</s:Header>`) +
      `<s:Body><s:Fault><s:Code>${code}</s:Code><s:Reason>` +
      `<s:Text xml:lang="${escapeXml(lang)}">${escapeXml(options.reason)}</s:Text>` +
      `</s:Reason></s:Fault></s:Body></s:Envelope>`,
  };
}

/** The HTTP `Content-Type` of a message with this action (RFC 3902). */
export function soapContentType(action: string): string {
  return `application/soap+xml; charset=utf-8; action="${action.replace(/["\\]/g, "\\$&")}"`;
}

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
  ) {}
}

function envelope(
  service: SoapService,
  headers: readonly string[],
  name: string,
  type: string,
  payload: unknown,
): Result<string, SoapEncodeFailure> {
  const texts = headers.join("");
  if (!isXmlText(texts)) return fail({ reason: "invalid-text" });
  let body: string;
  try {
    body = writeComplex(service, name, type, payload, "");
  } catch (error) {
    if (error instanceof EncodeError) return fail({ reason: error.reason, path: error.path });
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
): string {
  const fields = service.types[type]!;
  if (!isRecord(value)) throw new EncodeError("invalid-payload", path);
  for (const key of Object.keys(value)) {
    if (!fields.some((field) => field.name === key)) {
      throw new EncodeError("invalid-payload", pointer(path, key));
    }
  }
  let content = "";
  for (const field of fields) {
    const member = Object.hasOwn(value, field.name) ? value[field.name] : undefined;
    const at = pointer(path, field.name);
    if (member === undefined) {
      if (field.optional) continue;
      throw new EncodeError("invalid-payload", at);
    }
    if (field.list) {
      if (!Array.isArray(member) || (member.length === 0 && !field.optional)) {
        throw new EncodeError("invalid-payload", at);
      }
      member.forEach((item, index) => {
        content += writeField(service, field, item, pointer(at, index));
      });
    } else content += writeField(service, field, member, at);
  }
  return `<o:${name}>${content}</o:${name}>`;
}

function writeField(service: SoapService, field: SoapField, value: unknown, path: string): string {
  if (Object.hasOwn(service.types, field.type)) {
    return writeComplex(service, field.name, field.type, value, path);
  }
  const text = writePrimitive(field.type, value);
  if (text === undefined) throw new EncodeError("invalid-payload", path);
  if (!isXmlText(text)) throw new EncodeError("invalid-text", path);
  return element(`o:${field.name}`, text);
}

// `type` is a primitive of the dialect: the generator admits no other.
function writePrimitive(type: string, value: unknown): string | undefined {
  if (type === "string" || type === "dateTime") {
    return typeof value === "string" ? value : undefined;
  }
  if (type === "integer") {
    return Number.isInteger(value) && isInt32(value as number) ? String(value) : undefined;
  }
  if (type === "decimal") {
    return typeof value === "number" && Number.isFinite(value) ? plainDecimal(value) : undefined;
  }
  return typeof value === "boolean" ? String(value) : undefined;
}

const isInt32 = (value: number) => value >= -2_147_483_648 && value <= 2_147_483_647;

/** A finite number in the lexical space of `xsd:decimal`, which has no exponent. */
function plainDecimal(value: number): string {
  const text = String(Object.is(value, -0) ? 0 : value);
  if (!/e/i.test(text)) return text;
  return value.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 100 });
}

// ---------------------------------------------------------------- decoding

class DecodeError {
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
  const maxBytes = options.limits?.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxDepth = options.limits?.maxDepth ?? DEFAULT_MAX_DEPTH;
  for (const [name, limit] of [
    ["maxBytes", maxBytes],
    ["maxDepth", maxDepth],
  ] as const) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new TypeError(`${name} must be a positive integer`);
    }
  }
  if (options.role !== "csms" && options.role !== "station") {
    throw new TypeError('role must be "csms" or "station"');
  }
  const read = readXml(text, { maxBytes, maxDepth });
  if (!read.ok) return fail({ reason: read.error, faultCode: "Sender" });
  try {
    return { ok: true, value: decodeEnvelope(dialect, read.value, options.role) };
  } catch (error) {
    if (!(error instanceof DecodeError)) throw error;
    return fail({
      reason: error.reason,
      faultCode: error.faultCode,
      ...(error.path === undefined ? {} : { path: error.path }),
    });
  }
}

const isWhitespace = (text: string) => /^[ \t\r\n]*$/.test(text);
const SOAP_ATTRIBUTE = (local: string) => `{${SOAP12_NAMESPACE}}${local}`;

function decodeEnvelope(dialect: SoapDialect, root: XmlElement, role: Role): SoapMessage {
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
  const [content, ...extra] = body.children;
  if (content === undefined || extra.length > 0) throw refuse("not-an-envelope");

  if (content.uri === SOAP12_NAMESPACE && content.local === "Fault") {
    const headers = readHeaders(header, new Set());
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
  if (headers.action !== found.shape.action) throw refuse("action-mismatch", "Action");
  const payload = readComplex(service, content, found.shape.type, "");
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
  chargeBoxIdentity?: string;
}

const ADDRESS_HEADERS = new Set(["From", "ReplyTo", "FaultTo"]);
const TEXT_HEADERS = new Set(["Action", "MessageID", "RelatesTo", "To"]);

/**
 * Reads the header blocks. A block of WS-Addressing or `chargeBoxIdentity` (of
 * the namespaces in `identity`) is understood; any other one marked
 * `mustUnderstand` is refused with a MustUnderstand fault (SOAP 1.2 Part 1
 * §5.2.3), and an unmarked one is ignored.
 */
function readHeaders(header: XmlElement | undefined, identity: ReadonlySet<string>): Headers {
  const headers: Headers = {};
  const seen = new Set<string>();
  for (const block of header?.children ?? []) {
    const understood =
      (block.uri === WSA_NAMESPACE &&
        (TEXT_HEADERS.has(block.local) || ADDRESS_HEADERS.has(block.local))) ||
      (identity.has(block.uri) && block.local === "chargeBoxIdentity");
    if (!understood) {
      const mustUnderstand = block.attributes.get(SOAP_ATTRIBUTE("mustUnderstand"));
      if (mustUnderstand === "true" || mustUnderstand === "1") {
        throw refuse("header-not-understood", block.local, "MustUnderstand");
      }
      continue;
    }
    if (seen.has(block.local)) throw refuse("invalid-header", block.local);
    seen.add(block.local);
    if (block.local === "chargeBoxIdentity") {
      headers.chargeBoxIdentity = leafText(block, block.local);
      continue;
    }
    if (block.local === "RelatesTo") {
      const type = block.attributes.get("RelationshipType");
      if (type !== undefined && type !== WSA_REPLY) throw refuse("invalid-header", block.local);
    }
    if (TEXT_HEADERS.has(block.local)) {
      const value = leafText(block, block.local).trim();
      if (value === "") throw refuse("invalid-header", block.local);
      const key = (
        { Action: "action", MessageID: "messageId", RelatesTo: "relatesTo", To: "to" } as const
      )[block.local as "Action" | "MessageID" | "RelatesTo" | "To"];
      headers[key] = value;
      continue;
    }
    const [inner, ...rest] = block.children;
    if (inner?.uri !== WSA_NAMESPACE || inner.local !== "Address" || !isWhitespace(block.text)) {
      throw refuse("invalid-header", block.local);
    }
    // Reference parameters and metadata may follow the address; none is read.
    if (rest.some((item) => item.uri === WSA_NAMESPACE && item.local === "Address")) {
      throw refuse("invalid-header", block.local);
    }
    const value = leafText(inner, block.local).trim();
    if (value === "") throw refuse("invalid-header", block.local);
    if (block.local === "From") headers.from = value;
    else if (block.local === "ReplyTo") headers.replyTo = value;
  }
  return headers;
}

function leafText(element: XmlElement, path: string): string {
  if (element.children.length > 0) throw refuse("invalid-header", path);
  return element.text;
}

function readFault(fault: XmlElement): SoapFault {
  const invalid = () => refuse("invalid-fault");
  const named = (local: string) =>
    fault.children.filter((child) => child.uri === SOAP12_NAMESPACE && child.local === local);
  const [codeElement, ...moreCodes] = named("Code");
  const [reasonElement, ...moreReasons] = named("Reason");
  if (codeElement === undefined || reasonElement === undefined) throw invalid();
  if (moreCodes.length > 0 || moreReasons.length > 0) throw invalid();
  const value = (parent: XmlElement): SoapQName => {
    const [item] = parent.children.filter(
      (child) => child.uri === SOAP12_NAMESPACE && child.local === "Value",
    );
    if (item === undefined || item.children.length > 0) throw invalid();
    const qname = item.text.trim();
    const colon = qname.indexOf(":");
    const namespace = item.namespaces.get(colon < 0 ? "" : qname.slice(0, colon));
    if (namespace === undefined) throw invalid();
    return { namespace, local: colon < 0 ? qname : qname.slice(colon + 1) };
  };
  const code = value(codeElement);
  if (code.namespace !== SOAP12_NAMESPACE || !FAULT_CODES.includes(code.local as SoapFaultCode)) {
    throw invalid();
  }
  const subcodes: SoapQName[] = [];
  let parent = codeElement;
  for (;;) {
    const sub = parent.children.find(
      (child) => child.uri === SOAP12_NAMESPACE && child.local === "Subcode",
    );
    if (sub === undefined) break;
    subcodes.push(value(sub));
    parent = sub;
  }
  const reasons = reasonElement.children.map((text) => {
    const lang = text.attributes.get("{http://www.w3.org/XML/1998/namespace}lang");
    if (text.uri !== SOAP12_NAMESPACE || text.local !== "Text" || lang === undefined) {
      throw invalid();
    }
    if (text.children.length > 0) throw invalid();
    return { lang, text: text.text };
  });
  if (reasons.length === 0) throw invalid();
  return {
    code: code.local as SoapFaultCode,
    subcodes,
    reasons,
    detail: named("Detail").length > 0,
  };
}

function readComplex(service: SoapService, element: XmlElement, type: string, path: string) {
  const fields = service.types[type]!;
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
      items.push(readField(service, field, child, where));
      at += 1;
      if (!field.list && items.length > 1) throw refuse("invalid-body", pointer(path, field.name));
    }
    if (items.length === 0) {
      if (!field.optional) throw refuse("invalid-body", pointer(path, field.name));
      continue;
    }
    result[field.name] = field.list ? items : items[0];
  }
  if (at < children.length) throw refuse("invalid-body", path);
  return result;
}

function readField(service: SoapService, field: SoapField, element: XmlElement, path: string) {
  if (Object.hasOwn(service.types, field.type)) {
    return readComplex(service, element, field.type, path);
  }
  if (element.children.length > 0 || element.attributes.size > 0) {
    throw refuse("invalid-body", path);
  }
  const value = readPrimitive(field.type, element.text);
  if (value === undefined) throw refuse("invalid-body", path);
  return value;
}

// XSD Part 2 §3.2: every primitive but string collapses its whitespace.
function readPrimitive(type: string, text: string): string | number | boolean | undefined {
  if (type === "string") return text;
  const collapsed = text.replace(/[ \t\r\n]+/g, " ").trim();
  if (type === "dateTime") return collapsed;
  if (type === "integer") {
    if (!/^[+-]?[0-9]+$/.test(collapsed)) return undefined;
    const value = Number(collapsed);
    return isInt32(value) ? value + 0 : undefined;
  }
  if (type === "decimal") {
    if (!/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(collapsed)) return undefined;
    const value = Number(collapsed);
    return Number.isFinite(value) ? value + 0 : undefined;
  }
  return ({ true: true, "1": true, false: false, "0": false } as Record<string, boolean>)[
    collapsed
  ];
}

/** Whether `reply` answers the request whose headers are `request`. */
export function isReplyTo(
  request: Pick<SoapRequestAddressing, "messageId">,
  reply: SoapMessage,
): boolean {
  return reply.kind !== "request" && reply.addressing.relatesTo === request.messageId;
}
