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
  readonly namespaces: ReadonlyMap<string, string>;
}

export type XmlRefusal =
  | "too-large"
  | "too-deep"
  | "malformed-xml"
  | "doctype"
  | "processing-instruction"
  | "entity";

export interface XmlLimits {
  readonly maxBytes: number;
  readonly maxDepth: number;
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
 * The element depth of a document, read without building it, so that the parser
 * is never handed a nesting it would recurse into without bound. `undefined`
 * when the markup cannot be scanned: the validator then says why.
 */
function depthOf(text: string, bound: number): number | "too-deep" | undefined {
  let depth = 0;
  let deepest = 0;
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
    const tag = text.slice(at, end + 1);
    if (tag.startsWith("</")) depth -= 1;
    else if (!tag.startsWith("<?") && !tag.startsWith("<!") && !tag.endsWith("/>")) {
      depth += 1;
      deepest = Math.max(deepest, depth);
      if (deepest > bound) return "too-deep";
    }
    at = text.indexOf("<", end + 1);
  }
  return deepest;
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
  const body = text.startsWith("﻿") ? text.slice(1) : text;
  const declaration = /^<\?xml\s[^?]*\?>/.exec(body);
  const rest = declaration === null ? body : body.slice(declaration[0].length);
  if (/<!DOCTYPE/.test(rest) || /<!ENTITY/.test(rest)) return { ok: false, error: "doctype" };
  if (rest.includes("<?")) return { ok: false, error: "processing-instruction" };
  const depth = depthOf(rest, limits.maxDepth);
  if (depth === "too-deep") return { ok: false, error: "too-deep" };
  if (depth === undefined || XMLValidator.validate(body) !== true) {
    return { ok: false, error: "malformed-xml" };
  }
  const nodes = parser.parse(body) as ParsedNode[];
  const elements = nodes.filter((node) => elementName(node) !== undefined);
  if (elements.length !== 1) return { ok: false, error: "malformed-xml" };
  const scope = new Map([["xml", XML_NAMESPACE]]);
  const root = toElement(elements[0]!, scope);
  return root === "entity"
    ? { ok: false, error: "entity" }
    : root === undefined
      ? { ok: false, error: "malformed-xml" }
      : { ok: true, value: root };
}

function elementName(node: ParsedNode): string | undefined {
  return Object.keys(node).find((key) => key !== ":@" && key !== "#text" && key !== "#cdata");
}

function toElement(
  node: ParsedNode,
  outer: ReadonlyMap<string, string>,
): XmlElement | "entity" | undefined {
  const name = elementName(node)!;
  const raw = (node[":@"] ?? {}) as Record<string, string>;
  const scope = new Map(outer);
  const attributes = new Map<string, string>();
  const plain: [string, string][] = [];
  for (const [key, value] of Object.entries(raw)) {
    const decoded = decodeReferences(value);
    if (decoded === undefined) return "entity";
    if (key === "xmlns") scope.set("", decoded);
    else if (key.startsWith("xmlns:")) {
      if (decoded === "") return undefined;
      scope.set(key.slice(6), decoded);
    } else plain.push([key, decoded]);
  }
  for (const [key, value] of plain) {
    const colon = key.indexOf(":");
    if (colon < 0) {
      attributes.set(key, value);
      continue;
    }
    const uri = scope.get(key.slice(0, colon));
    if (uri === undefined || uri === XMLNS) return undefined;
    attributes.set(`{${uri}}${key.slice(colon + 1)}`, value);
  }
  const colon = name.indexOf(":");
  const uri = scope.get(colon < 0 ? "" : name.slice(0, colon));
  if (colon >= 0 && uri === undefined) return undefined;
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
      const element = toElement(child, scope);
      if (element === undefined || element === "entity") return element;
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

/** Escapes character data and attribute values (XML 1.0 §2.4, §3.3.3). */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\r/g, "&#13;");
}

/** Whether a string can be written as XML character data at all. */
export function isXmlText(value: string): boolean {
  for (const char of value) {
    if (!isXmlChar(char.codePointAt(0)!)) return false;
  }
  return true;
}
