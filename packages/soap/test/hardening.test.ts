// Adversarial inputs of the SOAP codec (review of #30): the XML a namespace-aware
// reader must refuse, the resources a message may cost, the SOAP 1.2 and
// WS-Addressing subset OCPP-S reads, and the inputs the encoder must refuse so
// that it never writes what the decoder would not read.
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  SOAP12_NAMESPACE,
  WSA_FAULT_ACTION,
  decodeSoap,
  encodeSoapFault,
  encodeSoapRequest,
  encodeSoapResponse,
} from "../src/index.js";
import { dialect } from "../src/v16.js";
import { readXml } from "../src/xml.js";
import type { XmlElement } from "../src/xml.js";

const S = `xmlns:s="${SOAP12_NAMESPACE}"`;
const A = `xmlns:a="http://www.w3.org/2005/08/addressing"`;
const CS = `xmlns:o="urn://Ocpp/Cs/2015/10/"`;
const LIMITS = { maxBytes: 262_144, maxDepth: 32, maxElements: 16_384, maxAttributes: 32 };
const ROLE = `${SOAP12_NAMESPACE}/role`;
const ID = "<o:chargeBoxIdentity>CP1</o:chargeBoxIdentity>";
const ACTION = '<a:Action s:mustUnderstand="true">/Heartbeat</a:Action>';
const MESSAGE_ID = "<a:MessageID>urn:uuid:1</a:MessageID>";

const envelope = (headers: string, body = "<o:heartbeatRequest/>", attributes = "") =>
  `<s:Envelope ${S} ${A} ${CS}${attributes}><s:Header>${headers}</s:Header><s:Body>${body}</s:Body></s:Envelope>`;
const heartbeat = (extra = "") => envelope(ID + ACTION + MESSAGE_ID + extra);
const decode = (text: string, limits = {}) => decodeSoap(dialect, text, { role: "csms", limits });
const refusal = (text: string, limits = {}) => {
  const result = decode(text, limits);
  if (result.ok) throw new Error("accepted");
  return result.error;
};
const accepted = (text: string) => {
  const result = decode(text);
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
  return result.value;
};
const read = (text: string, limits = LIMITS) => readXml(text, limits);
const root = (text: string): XmlElement => {
  const result = read(text);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe("the XML reader", () => {
  it("shares the namespace scope of an element that declares nothing", () => {
    const element = root('<r xmlns:p="u"><a><b/></a><c xmlns:q="v"><d/></c></r>');
    const [a, c] = element.children;
    expect(a!.namespaces).toBe(element.namespaces);
    expect(a!.children[0]!.namespaces).toBe(element.namespaces);
    expect(c!.namespaces).not.toBe(element.namespaces);
    expect(c!.children[0]!.namespaces).toBe(c!.namespaces);
    expect(c!.namespaces.get("p")).toBe("u");
    expect(c!.namespaces.get("q")).toBe("v");
    expect(element.namespaces.get("q")).toBeUndefined();
    expect(element.namespaces.get("xml")).toBe("http://www.w3.org/XML/1998/namespace");
  });

  it("reads a message of the most declarations and elements its limits let through", () => {
    // 31 levels each declaring 30 prefixes, then leaves up to the byte bound:
    // copied per element, these bindings would cost one map of up to 900 per leaf.
    let open = "";
    let close = "";
    for (let level = 0; level < 31; level += 1) {
      const declarations = Array.from(
        { length: 30 },
        (_, index) => ` xmlns:p${level}x${index}="urn:${level}:${index}"`,
      ).join("");
      open += `<e${level}${declarations}>`;
      close = `</e${level}>${close}`;
    }
    const leaves = "<l/>".repeat(Math.floor((LIMITS.maxBytes - open.length - close.length) / 4));
    const text = open + leaves + close;
    expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(LIMITS.maxBytes);
    const result = read(text, { ...LIMITS, maxElements: 100_000 });
    expect(result.ok).toBe(true);
    let deepest = result.ok ? result.value : undefined;
    while (deepest!.children[0]?.local.startsWith("e")) deepest = deepest!.children[0];
    const scopes = new Set(deepest!.children.map(({ namespaces }) => namespaces));
    expect(deepest!.children.length).toBeGreaterThan(30_000);
    expect(scopes.size).toBe(1);
    expect(deepest!.children[0]!.namespaces.get("p0x0")).toBe("urn:0:0");
  });

  it("bounds the elements and the attributes of a message before building it", () => {
    expect(read(`<r>${"<a/>".repeat(16_383)}</r>`).ok).toBe(true);
    expect(read(`<r>${"<a/>".repeat(16_384)}</r>`)).toEqual({
      ok: false,
      error: "too-many-elements",
    });
    const attributes = (count: number) =>
      `<r ${Array.from({ length: count }, (_, index) => `a${index}="v"`).join(" ")}/>`;
    expect(read(attributes(32)).ok).toBe(true);
    expect(read(attributes(33))).toEqual({ ok: false, error: "too-many-attributes" });
    expect(
      read(`<r xmlns:a="u" ${Array.from({ length: 32 }, (_, i) => `a:x${i}="v"`).join(" ")}/>`),
    ).toEqual({ ok: false, error: "too-many-attributes" });
  });

  it("counts an empty-element tag in the depth", () => {
    expect(read("<a><b/></a>", { ...LIMITS, maxDepth: 2 }).ok).toBe(true);
    expect(read("<a><b/></a>", { ...LIMITS, maxDepth: 1 })).toEqual({
      ok: false,
      error: "too-deep",
    });
  });

  it.each([
    ["xml bound to another name", '<r xmlns:xml="urn:x"/>'],
    ["xmlns declared", '<r xmlns:xmlns="urn:x"/>'],
    ["a prefix bound to the xml name", '<r xmlns:p="http://www.w3.org/XML/1998/namespace"/>'],
    ["a prefix bound to the xmlns name", '<r xmlns:p="http://www.w3.org/2000/xmlns/"/>'],
    ["the default bound to the xml name", '<r xmlns="http://www.w3.org/XML/1998/namespace"/>'],
    ["the default bound to the xmlns name", '<r xmlns="http://www.w3.org/2000/xmlns/"/>'],
    ["a prefix undeclared", '<r xmlns:p=""/>'],
    ["an element prefixed xmlns", "<xmlns:r/>"],
    ["an attribute twice by expanded name", '<r xmlns:a="u" xmlns:b="u" a:x="1" b:x="2"/>'],
    ["a name of two colons", '<r xmlns:a="u"><a:b:c/></r>'],
    ["an attribute name of two colons", '<r xmlns:a="u" a:b:c="1"/>'],
    ["an undeclared attribute prefix", '<r p:x="1"/>'],
    ["an undeclared element prefix", "<p:r/>"],
    ["a raw control character", "<r>\u0001</r>"],
    ["a raw non-character", "<r>￾</r>"],
    ["a lone surrogate", "<r>\uD800</r>"],
    ["a control character in an attribute", '<r a="\u0002"/>'],
  ])("refuses %s as malformed", (_name, text) => {
    expect(read(text)).toEqual({ ok: false, error: "malformed-xml" });
  });

  it("keeps xml bound to its name, and lets the default namespace be undeclared", () => {
    expect(read('<r xmlns:xml="http://www.w3.org/XML/1998/namespace"/>').ok).toBe(true);
    const element = root('<r xmlns="urn:x"><c xmlns=""/></r>');
    expect(element.uri).toBe("urn:x");
    expect(element.children[0]!.uri).toBe("");
  });

  it("normalizes line ends and attribute values as XML 1.0 does", () => {
    const element = root('<r a="x\ty\nz" b="x&#9;y&#10;z">1\r\n2\r3</r>');
    expect(element.text).toBe("1\n2\n3");
    expect(element.attributes.get("a")).toBe("x y z");
    expect(element.attributes.get("b")).toBe("x\ty\nz");
  });

  it("returns a refusal when the validator or the parser throws", () => {
    const validator = vi.spyOn(XMLValidator, "validate").mockImplementationOnce(() => {
      throw new Error("validator");
    });
    expect(read("<r/>")).toEqual({ ok: false, error: "malformed-xml" });
    validator.mockRestore();
    const parser = vi.spyOn(XMLParser.prototype, "parse").mockImplementationOnce(() => {
      throw new Error("parser");
    });
    expect(decode(heartbeat())).toEqual({
      ok: false,
      error: { reason: "malformed-xml", faultCode: "Sender" },
    });
    parser.mockRestore();
  });
});

describe("the SOAP 1.2 header model", () => {
  const unknown = (attributes: string) => `<x:Block xmlns:x="urn:x"${attributes}>v</x:Block>`;

  it("processes a block for no role, next or the ultimate receiver, and no other", () => {
    for (const role of ["", ` s:role="${ROLE}/next"`, ` s:role=" ${ROLE}/ultimateReceiver "`]) {
      expect(refusal(heartbeat(unknown(` s:mustUnderstand="true"${role}`)))).toEqual({
        reason: "header-not-understood",
        faultCode: "MustUnderstand",
        path: "Block",
      });
    }
    for (const role of [`${ROLE}/none`, "urn:some:intermediary"]) {
      expect(accepted(heartbeat(unknown(` s:mustUnderstand="true" s:role="${role}"`))).kind).toBe(
        "request",
      );
    }
    // A header of its own, for another role, is not read.
    const none = envelope(
      ID + `<a:Action s:role="${ROLE}/none">/Heartbeat</a:Action>` + MESSAGE_ID,
    );
    expect(refusal(none)).toEqual({
      reason: "invalid-header",
      faultCode: "Sender",
      path: "Action",
    });
  });

  it("refuses a mustUnderstand or a relay that is no xsd:boolean, and reads one that is", () => {
    for (const value of ["yes", "TRUE", "", "2"]) {
      for (const name of ["mustUnderstand", "relay"]) {
        expect(refusal(heartbeat(unknown(` s:${name}="${value}"`)))).toEqual({
          reason: "invalid-header",
          faultCode: "Sender",
          path: "Block",
        });
      }
    }
    expect(refusal(heartbeat(unknown(' s:mustUnderstand=" 1 "'))).reason).toBe(
      "header-not-understood",
    );
    expect(accepted(heartbeat(unknown(' s:mustUnderstand="0" s:relay="false"'))).kind).toBe(
      "request",
    );
  });

  it("refuses a header block that is not namespace qualified", () => {
    expect(refusal(heartbeat("<Block>v</Block>"))).toEqual({
      reason: "invalid-header",
      faultCode: "Sender",
      path: "Block",
    });
  });

  it("reads FaultTo, and an endpoint reference with empty reference parameters", () => {
    const message = accepted(
      heartbeat(
        '<a:ReplyTo><a:Address>urn:reply</a:Address><a:ReferenceParameters/><a:Metadata/><x:E xmlns:x="urn:x"/></a:ReplyTo>' +
          "<a:FaultTo><a:Address> urn:fault </a:Address></a:FaultTo>",
      ),
    );
    expect(message).toMatchObject({
      addressing: { replyTo: "urn:reply", faultTo: "urn:fault" },
    });
  });

  it("refuses reference parameters it would have to echo, and an endpoint reference out of order", () => {
    expect(
      refusal(
        heartbeat(
          '<a:ReplyTo><a:Address>urn:r</a:Address><a:ReferenceParameters><x:P xmlns:x="urn:x">1</x:P></a:ReferenceParameters></a:ReplyTo>',
        ),
      ),
    ).toEqual({
      reason: "unsupported-header",
      faultCode: "Sender",
      path: "ReplyTo/ReferenceParameters",
    });
    for (const inner of [
      "<a:Metadata/><a:ReferenceParameters/>",
      "<a:Metadata/><a:Metadata/>",
      "<a:Unknown/>",
      "<a:Address>urn:s</a:Address>",
    ]) {
      expect(
        refusal(heartbeat(`<a:FaultTo><a:Address>urn:r</a:Address>${inner}</a:FaultTo>`)),
      ).toEqual({ reason: "invalid-header", faultCode: "Sender", path: "FaultTo" });
    }
  });

  it("refuses an encoding style: document-literal only", () => {
    expect(
      refusal(envelope(ID + ACTION + MESSAGE_ID, '<o:heartbeatRequest s:encodingStyle="urn:e"/>')),
    ).toEqual({ reason: "unsupported-encoding", faultCode: "DataEncodingUnknown" });
    expect(
      refusal(
        envelope(ID + '<a:Action s:encodingStyle="urn:e">/Heartbeat</a:Action>' + MESSAGE_ID),
      ),
    ).toEqual({ reason: "unsupported-encoding", faultCode: "DataEncodingUnknown", path: "Action" });
    expect(
      refusal(envelope(ID + ACTION + MESSAGE_ID, undefined, ' s:encodingStyle="urn:e"')),
    ).toEqual({ reason: "not-an-envelope", faultCode: "Sender" });
    expect(refusal(envelope(ID + ACTION + MESSAGE_ID, undefined, ' unqualified="1"'))).toEqual({
      reason: "not-an-envelope",
      faultCode: "Sender",
    });
    expect(
      refusal(
        `<s:Envelope ${S} ${A} ${CS}><s:Header x="1">${ID + ACTION + MESSAGE_ID}</s:Header><s:Body><o:heartbeatRequest/></s:Body></s:Envelope>`,
      ).reason,
    ).toBe("not-an-envelope");
    expect(
      accepted(
        `<s:Envelope ${S} ${A} ${CS} xmlns:x="urn:x" x:ext="1"><s:Header>${ID + ACTION + MESSAGE_ID}</s:Header><s:Body x:ext="1"><o:heartbeatRequest/></s:Body></s:Envelope>`,
      ).kind,
    ).toBe("request");
  });
});

describe("a Fault", () => {
  const fault = (inner: string, headers = "") =>
    `<s:Envelope ${S} ${A}>${headers === "" ? "" : `<s:Header>${headers}</s:Header>`}<s:Body><s:Fault>${inner}</s:Fault></s:Body></s:Envelope>`;
  const CODE = "<s:Code><s:Value>s:Sender</s:Value></s:Code>";
  const REASON = '<s:Reason><s:Text xml:lang="en">r</s:Text></s:Reason>';

  it("reads Node, Role and Detail in order", () => {
    expect(
      accepted(
        fault(
          `${CODE}${REASON}<s:Node>urn:n</s:Node><s:Role>urn:r</s:Role><s:Detail><x/></s:Detail>`,
        ),
      ),
    ).toMatchObject({ kind: "fault", fault: { code: "Sender", detail: true } });
  });

  it.each([
    ["Reason before Code", `${REASON}${CODE}`],
    ["an unknown child", `${CODE}${REASON}<s:Other/>`],
    ["a foreign child", `${CODE}${REASON}<x:Detail xmlns:x="urn:x"/>`],
    ["Detail twice", `${CODE}${REASON}<s:Detail/><s:Detail/>`],
    ["Node after Role", `${CODE}${REASON}<s:Role>r</s:Role><s:Node>n</s:Node>`],
    ["markup in Node", `${CODE}${REASON}<s:Node><x/></s:Node>`],
    ["text in the Fault", `t${CODE}${REASON}`],
    ["text in the Code", `<s:Code>t<s:Value>s:Sender</s:Value></s:Code>${REASON}`],
    ["a Code without its Value", `<s:Code/>${REASON}`],
    [
      "a Code with two Subcodes",
      `<s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value>s:a</s:Value></s:Subcode><s:Subcode><s:Value>s:b</s:Value></s:Subcode></s:Code>${REASON}`,
    ],
    [
      "a Code with another child",
      `<s:Code><s:Value>s:Sender</s:Value><s:Other/></s:Code>${REASON}`,
    ],
    [
      "a Subcode whose local name is no NCName",
      `<s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value>s:1a</s:Value></s:Subcode></s:Code>${REASON}`,
    ],
    [
      "a Subcode in no namespace",
      `<s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value>a</s:Value></s:Subcode></s:Code>${REASON}`,
    ],
    ["a Reason with text", `${CODE}<s:Reason>t<s:Text xml:lang="en">r</s:Text></s:Reason>`],
  ])("refuses %s", (_name, inner) => {
    expect(refusal(fault(inner))).toEqual({ reason: "invalid-fault", faultCode: "Sender" });
  });

  it("takes the SOAP fault action or WS-Addressing's, and refuses another", () => {
    const action = (value: string) => `<a:Action>${value}</a:Action>`;
    for (const value of [WSA_FAULT_ACTION, "http://www.w3.org/2005/08/addressing/fault"]) {
      expect(accepted(fault(CODE + REASON, action(value))).kind).toBe("fault");
    }
    expect(refusal(fault(CODE + REASON, action("/Heartbeat")))).toEqual({
      reason: "action-mismatch",
      faultCode: "Sender",
      path: "Action",
    });
  });
});

describe("the encoder", () => {
  const ok = { messageId: "urn:uuid:1", to: "http://csms.example/ocpp" };
  const heartbeatRequest = (
    addressing: Record<string, unknown>,
    chargeBoxIdentity: unknown = "CP1",
  ) =>
    encodeSoapRequest(dialect, {
      sender: "station",
      action: "Heartbeat",
      chargeBoxIdentity: chargeBoxIdentity as string,
      payload: {},
      addressing: addressing as never,
    });

  it.each([
    ["MessageID", { ...ok, messageId: "" }],
    ["MessageID", { ...ok, messageId: " urn:1" }],
    ["MessageID", { ...ok, messageId: "urn:a  b" }],
    ["MessageID", { ...ok, messageId: 7 }],
    ["To", { ...ok, to: "a\tb" }],
    ["To", { messageId: "m" }],
    ["From", { ...ok, from: "" }],
    ["ReplyTo", { ...ok, replyTo: "\u0000" }],
    ["FaultTo", { ...ok, faultTo: " " }],
  ])("refuses a %s the decoder would not read back", (path, addressing) => {
    expect(heartbeatRequest(addressing)).toEqual({
      ok: false,
      error: { reason: "invalid-addressing", path },
    });
  });

  it("refuses a chargeBoxIdentity that is no string", () => {
    expect(heartbeatRequest(ok, 7)).toEqual({
      ok: false,
      error: { reason: "invalid-addressing", path: "chargeBoxIdentity" },
    });
  });

  it("writes FaultTo, which the decoder reads back", () => {
    const written = heartbeatRequest({ ...ok, faultTo: "urn:fault" });
    expect(written.ok && accepted(written.value)).toMatchObject({
      addressing: { faultTo: "urn:fault" },
    });
  });

  it("checks the addressing of a response and of a Fault as of a request", () => {
    expect(
      encodeSoapResponse(dialect, {
        requester: "station",
        action: "Heartbeat",
        payload: { currentTime: "2026-01-01T00:00:00Z" },
        addressing: { relatesTo: "" },
      }),
    ).toEqual({ ok: false, error: { reason: "invalid-addressing", path: "RelatesTo" } });
    for (const addressing of [
      { relatesTo: "m", messageId: "￿" },
      { relatesTo: "m", to: "a  b" },
    ]) {
      expect(encodeSoapFault({ code: "Sender", reason: "r", addressing }).ok).toBe(false);
    }
  });

  it("refuses a Fault language or subcode it could not write as one", () => {
    for (const lang of ["", "en_US", "abcdefghi", 7 as never]) {
      expect(encodeSoapFault({ code: "Sender", reason: "r", lang })).toEqual({
        ok: false,
        error: { reason: "invalid-text" },
      });
    }
    for (const namespace of [
      "",
      "http://www.w3.org/XML/1998/namespace",
      "http://www.w3.org/2000/xmlns/",
    ]) {
      expect(
        encodeSoapFault({ code: "Sender", reason: "r", subcodes: [{ namespace, local: "x" }] }).ok,
      ).toBe(false);
    }
  });

  it("refuses a sparse list of subcodes", () => {
    // eslint-disable-next-line no-sparse-arrays
    const subcodes = [{ namespace: "urn:x", local: "a" }, , { namespace: "urn:x", local: "b" }];
    expect(encodeSoapFault({ code: "Sender", reason: "r", subcodes: subcodes as never })).toEqual({
      ok: false,
      error: { reason: "invalid-text" },
    });
  });

  it("accepts a dateTime whose date exists, leap days included", () => {
    for (const timestamp of [
      "2024-02-29T00:00:00Z",
      "2000-02-29T00:00:00Z",
      "2026-12-31T23:59:59Z",
      "-0001-02-29T00:00:00Z",
      "-0005-02-29T00:00:00Z",
      "12026-02-28T00:00:00",
    ]) {
      expect(
        encodeSoapRequest(dialect, {
          sender: "station",
          action: "MeterValues",
          chargeBoxIdentity: "CP1",
          payload: { connectorId: 1, meterValue: [{ timestamp, sampledValue: [{ value: "1" }] }] },
          addressing: ok,
        } as never).ok,
      ).toBe(true);
    }
  });

  it("refuses a hole of a sparse list, and a dateTime outside its lexical space", () => {
    const sampled = [{ value: "1" }];
    // eslint-disable-next-line no-sparse-arrays
    const sparse = [{ timestamp: "2026-01-01T00:00:00Z", sampledValue: sampled }, ,];
    sparse.length = 2;
    const meter = (meterValue: unknown) =>
      encodeSoapRequest(dialect, {
        sender: "station",
        action: "MeterValues",
        chargeBoxIdentity: "CP1",
        payload: { connectorId: 1, meterValue } as never,
        addressing: ok,
      });
    expect(meter(sparse)).toEqual({
      ok: false,
      error: { reason: "invalid-payload", path: "/meterValue/1", constraint: "type" },
    });
    for (const timestamp of [
      "t",
      " 2026-01-01T00:00:00Z",
      "2026-13-01T00:00:00Z",
      "2026-01-01",
      "2026-02-31T00:00:00Z",
      "2026-04-31T00:00:00Z",
      "2026-02-29T00:00:00Z",
      "1900-02-29T00:00:00Z",
      "0000-01-01T00:00:00Z",
      "-0000-01-01T00:00:00Z",
      "-0002-02-29T00:00:00Z",
    ]) {
      expect(meter([{ timestamp, sampledValue: sampled }])).toEqual({
        ok: false,
        error: { reason: "invalid-payload", path: "/meterValue/0/timestamp", constraint: "type" },
      });
    }
  });
});
