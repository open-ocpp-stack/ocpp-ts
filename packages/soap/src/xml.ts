// The XML reading and writing of the codec: the only module that imports the parser.
import { XMLParser, XMLValidator } from "fast-xml-parser";

/** An element read from a message, its name resolved against its namespace scope. */
export interface XmlElement {
  readonly uri: string;
  readonly local: string;
  /** Attributes by `{uri}local` (`local` alone when unqualified), values decoded. */
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: readonly XmlElement[];
  /** The character data directly inside the element, entity references decoded. */
  readonly text: string;
  /** The prefixes in scope, to resolve a QName in text such as a Fault code. */
  readonly namespaces: XmlNamespaces;
}

/**
 * The namespace bindings in scope of an element, `""` for the default one. An
 * element shares the scope of its parent unless it declares a binding, so that
 * a document costs one binding per declaration, not per element.
 */
interface XmlNamespaces {
  get(prefix: string): string | undefined;
}

class Scope implements XmlNamespaces {
  constructor(
    private readonly own: ReadonlyMap<string, string>,
    private readonly parent?: Scope,
  ) {}

  get(prefix: string): string | undefined {
    // The chain is no longer than the depth the scan bounded.
    return this.own.has(prefix) ? this.own.get(prefix) : this.parent?.get(prefix);
  }
}

export type XmlRefusal =
  | "too-large"
  | "too-deep"
  | "too-many-elements"
  | "too-many-attributes"
  | "malformed-xml"
  | "doctype"
  | "processing-instruction"
  | "entity";

export interface XmlLimits {
  readonly maxBytes: number;
  readonly maxDepth: number;
  /** Elements in the document, counted by the scan before parsing. */
  readonly maxElements: number;
  /** Attributes of one element, namespace declarations included. */
  readonly maxAttributes: number;
}

type ParsedNode = Record<string, unknown>;

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "",
  allowBooleanAttributes: false,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: false,
  htmlEntities: false,
  ignoreDeclaration: true,
  ignorePiTags: false,
  trimValues: false,
  cdataPropName: "#cdata",
  commentPropName: false,
});

const XMLNS = "http://www.w3.org/2000/xmlns/";
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const encoder = new TextEncoder();

// The five predefined entities and character references (XML 1.0 §4.1, §4.6):
// with no document type declaration, no other entity can be declared.
const reference = /&(?:(lt|gt|amp|quot|apos)|#([0-9]+)|#x([0-9a-fA-F]+));|&/g;
const predefined: Readonly<Record<string, string>> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

function decodeReferences(text: string): string | undefined {
  let refused = false;
  const decoded = text.replace(reference, (whole, name, decimal, hex) => {
    if (name !== undefined) return predefined[name as string]!;
    const code =
      decimal !== undefined
        ? Number(decimal)
        : hex !== undefined
          ? Number.parseInt(hex as string, 16)
          : Number.NaN;
    if (!isXmlChar(code)) {
      refused = true;
      return whole;
    }
    return String.fromCodePoint(code);
  });
  return refused ? undefined : decoded;
}

// XML 1.0 §2.2, Char.
const isXmlChar = (code: number) =>
  code === 0x9 ||
  code === 0xa ||
  code === 0xd ||
  (code >= 0x20 && code <= 0xd7ff) ||
  (code >= 0xe000 && code <= 0xfffd) ||
  (code >= 0x10000 && code <= 0x10ffff);

/**
 * The element depth and count of a document, read without building it, so that
 * the parser is never handed a nesting it would recurse into without bound. An
 * empty-element tag counts as an element one level down. `undefined` when the
 * markup cannot be scanned: the validator then says why.
 */
function scan(
  text: string,
  limits: XmlLimits,
): "too-deep" | "too-many-elements" | "ok" | undefined {
  let depth = 0;
  let elements = 0;
  let at = text.indexOf("<");
  while (at >= 0) {
    if (text.startsWith("<!--", at)) {
      const end = text.indexOf("-->", at + 4);
      if (end < 0) return undefined;
      at = text.indexOf("<", end + 3);
      continue;
    }
    if (text.startsWith("<![CDATA[", at)) {
      const end = text.indexOf("]]>", at + 9);
      if (end < 0) return undefined;
      at = text.indexOf("<", end + 3);
      continue;
    }
    let end = at + 1;
    let quote: string | undefined;
    for (; end < text.length; end += 1) {
      const char = text[end];
      if (quote !== undefined) {
        if (char === quote) quote = undefined;
      } else if (char === '"' || char === "'") quote = char;
      else if (char === ">") break;
    }
    if (end >= text.length) return undefined;
    if (text[at + 1] === "/") depth -= 1;
    else if (text[at + 1] !== "?" && text[at + 1] !== "!") {
      elements += 1;
      if (elements > limits.maxElements) return "too-many-elements";
      if (depth + 1 > limits.maxDepth) return "too-deep";
      if (text[end - 1] !== "/") depth += 1;
    }
    at = text.indexOf("<", end + 1);
  }
  return "ok";
}

/**
 * Reads a document under the policy of ADR 0017: bounded in bytes and depth,
 * well formed, with no document type declaration (SOAP 1.2 Part 1 §5), no
 * processing instruction but the XML declaration, and no entity reference but
 * the predefined ones and character references.
 */
export function readXml(
  text: string,
  limits: XmlLimits,
): { ok: true; value: XmlElement } | { ok: false; error: XmlRefusal } {
  if (encoder.encode(text).byteLength > limits.maxBytes) return { ok: false, error: "too-large" };
  const bom = text.startsWith("\uFEFF") ? text.slice(1) : text;
  // Characters XML 1.0 §2.2 excludes, raw: no reference can make them legal.
  if (!isXmlText(bom)) return { ok: false, error: "malformed-xml" };
  // End-of-line handling (XML 1.0 §2.11), before any markup is read.
  const body = bom.replace(/\r\n?/g, "\n");
  const declaration = /^<\?xml\s[^?]*\?>/.exec(body);
  const rest = declaration === null ? body : body.slice(declaration[0].length);
  if (/<!DOCTYPE/.test(rest) || /<!ENTITY/.test(rest)) return { ok: false, error: "doctype" };
  if (rest.includes("<?")) return { ok: false, error: "processing-instruction" };
  const shape = scan(rest, limits);
  if (shape === "too-deep" || shape === "too-many-elements") return { ok: false, error: shape };
  let nodes: ParsedNode[];
  try {
    if (shape === undefined || XMLValidator.validate(body) !== true) {
      return { ok: false, error: "malformed-xml" };
    }
    nodes = parser.parse(body) as ParsedNode[];
  } catch {
    // The validator accepted it and the parser did not: still the sender's.
    return { ok: false, error: "malformed-xml" };
  }
  const elements = nodes.filter((node) => elementName(node) !== undefined);
  if (elements.length !== 1) return { ok: false, error: "malformed-xml" };
  const root = toElement(elements[0]!, new Scope(new Map([["xml", XML_NAMESPACE]])), limits);
  return typeof root === "string" ? { ok: false, error: root } : { ok: true, value: root };
}

function elementName(node: ParsedNode): string | undefined {
  return Object.keys(node).find((key) => key !== ":@" && key !== "#text" && key !== "#cdata");
}

// Namespaces in XML 1.0 §3 (QName): one colon at most, never at an end.
const qname = /^[^:]+(?::[^:]+)?$/;

/**
 * The binding a declaration makes, or `undefined` when Namespaces in XML 1.0 §3
 * forbids it: `xmlns` is never declared, `xml` only to its own name, no other
 * prefix nor the default to either reserved name, and no prefix to `""`.
 */
function binding(prefix: string, uri: string): boolean {
  if (prefix === "xmlns" || uri === XMLNS) return false;
  if (prefix === "xml") return uri === XML_NAMESPACE;
  if (uri === XML_NAMESPACE) return false;
  return prefix === "" || uri !== "";
}

type ElementOutcome = XmlElement | "entity" | "malformed-xml" | "too-many-attributes";

function toElement(node: ParsedNode, outer: Scope, limits: XmlLimits): ElementOutcome {
  const name = elementName(node)!;
  if (!qname.test(name)) return "malformed-xml";
  const raw = Object.entries((node[":@"] ?? {}) as Record<string, string>);
  if (raw.length > limits.maxAttributes) return "too-many-attributes";
  const declared = new Map<string, string>();
  const plain: [string, string][] = [];
  for (const [key, value] of raw) {
    if (!qname.test(key)) return "malformed-xml";
    // Attribute-value normalization (XML 1.0 §3.3.3): a literal white space
    // character is a space, a character reference is kept.
    const decoded = decodeReferences(value.replace(/[\t\n]/g, " "));
    if (decoded === undefined) return "entity";
    const prefix = key === "xmlns" ? "" : key.startsWith("xmlns:") ? key.slice(6) : undefined;
    if (prefix === undefined) plain.push([key, decoded]);
    else if (!binding(prefix, decoded)) return "malformed-xml";
    else declared.set(prefix, decoded);
  }
  const scope = declared.size === 0 ? outer : new Scope(declared, outer);
  const attributes = new Map<string, string>();
  for (const [key, value] of plain) {
    const colon = key.indexOf(":");
    let expanded = key;
    if (colon >= 0) {
      const uri = scope.get(key.slice(0, colon));
      if (uri === undefined || uri === "") return "malformed-xml";
      expanded = `{${uri}}${key.slice(colon + 1)}`;
    }
    // Unique by expanded name, not by spelling (Namespaces in XML 1.0 §6.3).
    if (attributes.has(expanded)) return "malformed-xml";
    attributes.set(expanded, value);
  }
  const colon = name.indexOf(":");
  const prefix = colon < 0 ? "" : name.slice(0, colon);
  if (prefix === "xmlns") return "malformed-xml";
  const uri = scope.get(prefix);
  if (colon >= 0 && (uri === undefined || uri === "")) return "malformed-xml";
  const children: XmlElement[] = [];
  let text = "";
  for (const child of (node[name] ?? []) as ParsedNode[]) {
    if ("#text" in child) {
      const decoded = decodeReferences(String(child["#text"]));
      if (decoded === undefined) return "entity";
      text += decoded;
    } else if ("#cdata" in child) {
      for (const part of child["#cdata"] as ParsedNode[]) text += String(part["#text"] ?? "");
    } else if (elementName(child) !== undefined) {
      const element = toElement(child, scope, limits);
      if (typeof element === "string") return element;
      children.push(element);
    }
  }
  return {
    uri: uri ?? "",
    local: colon < 0 ? name : name.slice(colon + 1),
    attributes,
    children,
    text,
    namespaces: scope,
  };
}

/**
 * Escapes character data and attribute values (XML 1.0 §2.4, §3.3.3): `\r`
 * would be read as `\n`, and a tab or a line feed in an attribute as a space.
 */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\r/g, "&#13;")
    .replace(/\t/g, "&#9;")
    .replace(/\n/g, "&#10;");
}

/** Whether a string can be written as XML character data at all. */
export function isXmlText(value: string): boolean {
  for (const char of value) {
    if (!isXmlChar(char.codePointAt(0)!)) return false;
  }
  return true;
}
