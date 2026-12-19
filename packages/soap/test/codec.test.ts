// The SOAP 1.2 codec of OCPP 1.6: envelopes, WS-Addressing, Faults, refusals.
import { describe, expect, it } from "vite-plus/test";
import { createValidator } from "../../sdk/src/validation/index.js";
import { schemas } from "../../sdk/src/validation/v16.js";
import {
  SOAP12_NAMESPACE,
  WSA_ADDRESSING_FAULT_ACTION,
  WSA_FAULT_ACTION,
  cxfFaultAction,
  decodeSoap,
  encodeSoapFault,
  encodeSoapRequest,
  encodeSoapResponse,
  isReplyTo,
  soapContentType,
  type SoapMessage,
  type SoapService,
} from "../src/index.js";
import { dialect } from "../src/v16.js";

const CSMS_URL = "http://csms.example/ocpp";
const STATION_URL = "http://station.example/ocpp";
const S = `xmlns:s="${SOAP12_NAMESPACE}"`;
const A = `xmlns:a="http://www.w3.org/2005/08/addressing"`;
const CS = `xmlns:o="urn://Ocpp/Cs/2015/10/"`;
const CP = `xmlns:o="urn://Ocpp/Cp/2015/10/"`;

const request = (
  body: string,
  { headers, namespace = CS }: { headers?: string; namespace?: string } = {},
) =>
  `<s:Envelope ${S} ${A} ${namespace}><s:Header>${
    headers ??
    "<o:chargeBoxIdentity>CP1</o:chargeBoxIdentity>" +
      '<a:Action s:mustUnderstand="true">/Heartbeat</a:Action>' +
      '<a:MessageID s:mustUnderstand="true">urn:uuid:1</a:MessageID>' +
      `<a:To s:mustUnderstand="true">${CSMS_URL}</a:To>`
  }</s:Header><s:Body>${body}</s:Body></s:Envelope>`;
const heartbeat = request("<o:heartbeatRequest/>");

const decoded = (text: string, role: "csms" | "station" = "csms") => {
  const result = decodeSoap(dialect, text, { role });
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
  return result.value;
};
const refusal = (text: string, role: "csms" | "station" = "csms", limits = {}) => {
  const result = decodeSoap(dialect, text, { role, limits });
  if (result.ok) throw new Error("accepted");
  return result.error;
};

// A payload with every member of a type, lists of two items.
const SAMPLE = {
  string: "a<&>\"'b",
  integer: -7,
  anyURI: "https://example.com/firmware.bin",
  decimal: 1.5,
  boolean: true,
  dateTime: "2026-12-12T20:00:00.000Z",
};
function sample(service: SoapService, type: string): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const field of service.types[type]!) {
    const value = () =>
      Object.hasOwn(service.types, field.type)
        ? sample(service, field.type)
        : SAMPLE[field.type as keyof typeof SAMPLE];
    payload[field.name] = field.list ? [value(), value()] : value();
  }
  return payload;
}
const minimal = (service: SoapService, type: string): Record<string, unknown> =>
  Object.fromEntries(
    service.types[type]!.filter((field) => !field.optional).map((field) => {
      const value = Object.hasOwn(service.types, field.type)
        ? minimal(service, field.type)
        : SAMPLE[field.type as keyof typeof SAMPLE];
      return [field.name, field.list ? [value] : value];
    }),
  );

describe("encodeSoapRequest and encodeSoapResponse", () => {
  it("write a Heartbeat with the WS-Addressing headers of the request", () => {
    const encoded = encodeSoapRequest(dialect, {
      sender: "station",
      action: "Heartbeat",
      chargeBoxIdentity: "CP1",
      payload: {},
      addressing: { messageId: "urn:uuid:1", to: CSMS_URL, from: STATION_URL },
    });
    expect(encoded).toEqual({
      ok: true,
      value:
        `<s:Envelope ${S} ${A} ${CS}><s:Header>` +
        "<o:chargeBoxIdentity>CP1</o:chargeBoxIdentity>" +
        '<a:Action s:mustUnderstand="true">/Heartbeat</a:Action>' +
        '<a:MessageID s:mustUnderstand="true">urn:uuid:1</a:MessageID>' +
        `<a:From><a:Address>${STATION_URL}</a:Address></a:From>` +
        "<a:ReplyTo><a:Address>http://www.w3.org/2005/08/addressing/anonymous</a:Address></a:ReplyTo>" +
        `<a:To s:mustUnderstand="true">${CSMS_URL}</a:To>` +
        "</s:Header><s:Body><o:heartbeatRequest></o:heartbeatRequest></s:Body></s:Envelope>",
    });
  });

  it("writes the members of a type in the order of the WSDL, whatever the order of the payload", () => {
    const encoded = encodeSoapRequest(dialect, {
      sender: "station",
      action: "StartTransaction",
      chargeBoxIdentity: "CP1",
      payload: { timestamp: "2026-12-12T20:00:00Z", meterStart: 0, idTag: "T", connectorId: 1 },
      addressing: { messageId: "m", to: CSMS_URL },
    });
    expect(
      encoded.ok &&
        /<o:startTransactionRequest>(.*)<\/o:startTransactionRequest>/.exec(encoded.value)?.[1],
    ).toBe(
      "<o:connectorId>1</o:connectorId><o:idTag>T</o:idTag>" +
        "<o:timestamp>2026-12-12T20:00:00Z</o:timestamp><o:meterStart>0</o:meterStart>",
    );
  });

  for (const role of ["csms", "station"] as const) {
    const service = dialect.services[role];
    const sender = role === "csms" ? "station" : "csms";
    for (const [action, operation] of Object.entries(service.operations)) {
      for (const fill of [sample, minimal]) {
        it(`round-trip a ${fill.name} ${action} to the ${role}'s service, both ways`, () => {
          const payload = fill(service, operation.request.type);
          const call = encodeSoapRequest(dialect, {
            sender,
            action: action as "Heartbeat",
            chargeBoxIdentity: "CP<1>",
            payload: payload as never,
            addressing: {
              messageId: `urn:uuid:${action}`,
              to: role === "csms" ? CSMS_URL : STATION_URL,
            },
          });
          if (!call.ok) throw new Error(JSON.stringify(call.error));
          const read = decoded(call.value, role);
          expect(read).toMatchObject({
            kind: "request",
            action,
            sender,
            chargeBoxIdentity: "CP<1>",
            payload,
          });
          expect((read as { payload: unknown }).payload).toEqual(payload);

          const answer = fill(service, operation.response.type);
          const reply = encodeSoapResponse(dialect, {
            requester: sender,
            action: action as "Heartbeat",
            payload: answer as never,
            addressing: { relatesTo: `urn:uuid:${action}` },
          });
          if (!reply.ok) throw new Error(JSON.stringify(reply.error));
          const back = decoded(reply.value, sender);
          expect(back).toEqual({
            kind: "response",
            action,
            addressing: { action: operation.response.action, relatesTo: `urn:uuid:${action}` },
            payload: answer,
          });
          expect(isReplyTo({ messageId: `urn:uuid:${action}` }, back)).toBe(true);
          expect(isReplyTo({ messageId: "another" }, back)).toBe(false);
        });
      }
    }
  }

  it("decode payloads that the 1.6 JSON schemas accept", () => {
    const validator = createValidator({ version: "1.6", schemas });
    const boot = {
      chargePointVendor: "V",
      chargePointModel: "M",
      firmwareVersion: "1.0",
    };
    const meter = {
      connectorId: 1,
      transactionId: 7,
      meterValue: [
        {
          timestamp: "2026-12-12T20:00:00Z",
          sampledValue: [
            { value: "12.5", measurand: "Energy.Active.Import.Register", unit: "kWh" },
          ],
        },
      ],
    };
    for (const [action, payload] of [
      ["BootNotification", boot],
      ["MeterValues", meter],
    ] as const) {
      const call = encodeSoapRequest(dialect, {
        sender: "station",
        action,
        chargeBoxIdentity: "CP1",
        payload: payload as never,
        addressing: { messageId: "m", to: CSMS_URL },
      });
      if (!call.ok) throw new Error("not encoded");
      const read = decoded(call.value) as Extract<SoapMessage, { kind: "request" }>;
      expect(validator.validate(action, "request", read.payload)).toEqual({
        ok: true,
        value: undefined,
      });
      expect(read.payload).toEqual(payload);
    }
    const profile = {
      connectorId: 1,
      csChargingProfiles: {
        chargingProfileId: 1,
        stackLevel: 0,
        chargingProfilePurpose: "TxDefaultProfile",
        chargingProfileKind: "Absolute",
        chargingSchedule: {
          chargingRateUnit: "A",
          chargingSchedulePeriod: [{ startPeriod: 0, limit: 16.5 }],
        },
      },
    } as const;
    const call = encodeSoapRequest(dialect, {
      sender: "csms",
      action: "SetChargingProfile",
      chargeBoxIdentity: "CP1",
      payload: profile,
      addressing: { messageId: "m", to: STATION_URL },
    });
    if (!call.ok) throw new Error("not encoded");
    const read = decoded(call.value, "station") as Extract<SoapMessage, { kind: "request" }>;
    expect(read.payload).toEqual(profile);
    expect(validator.validate("SetChargingProfile", "request", read.payload).ok).toBe(true);
  });

  it("write a decimal without an exponent, which xsd:decimal has not", () => {
    for (const [limit, text] of [
      [1e21, "1000000000000000000000"],
      [-0, "0"],
      [16.5, "16.5"],
    ] as const) {
      const encoded = encodeSoapRequest(dialect, {
        sender: "csms",
        action: "SetChargingProfile",
        chargeBoxIdentity: "CP1",
        payload: {
          connectorId: 1,
          csChargingProfiles: {
            chargingProfileId: 1,
            stackLevel: 0,
            chargingProfilePurpose: "TxProfile",
            chargingProfileKind: "Relative",
            chargingSchedule: {
              chargingRateUnit: "W",
              chargingSchedulePeriod: [{ startPeriod: 0, limit }],
            },
          },
        },
        addressing: { messageId: "m", to: STATION_URL },
      });
      expect(encoded.ok && encoded.value).toContain(`<o:limit>${text}</o:limit>`);
    }
  });

  it("refuse a decimal past its fractionDigits, which the decoder decides on the text", () => {
    const encoded = (limit: number) =>
      encodeSoapResponse(dialect, {
        requester: "csms",
        action: "GetCompositeSchedule",
        payload: {
          status: "Accepted",
          chargingSchedule: {
            chargingRateUnit: "W",
            chargingSchedulePeriod: [{ startPeriod: 0, limit }],
          },
        },
        addressing: { relatesTo: "m" },
      });
    const path = "/chargingSchedule/chargingSchedulePeriod/0/limit";
    for (const limit of [1e-7, 0.25, 0.1 + 0.2]) {
      expect(encoded(limit)).toEqual({
        ok: false,
        error: { reason: "invalid-payload", path, constraint: "fractionDigits" },
      });
    }
    expect(encoded(0.1).ok).toBe(true);
  });

  it("refuse what the WSDL cannot carry, naming the member and never its value", () => {
    const refuse = (payload: unknown, action = "StartTransaction") =>
      encodeSoapRequest(dialect, {
        sender: "station",
        action: action as "StartTransaction",
        chargeBoxIdentity: "CP1",
        payload: payload as never,
        addressing: { messageId: "m", to: CSMS_URL },
      });
    const start = { connectorId: 1, idTag: "T", timestamp: "2026-12-12T20:00:00Z", meterStart: 0 };
    expect(refuse({ ...start, secret: "s3cr3t" })).toEqual({
      ok: false,
      error: { reason: "invalid-payload", path: "/secret", constraint: "element" },
    });
    const { idTag: _, ...withoutTag } = start;
    expect(refuse(withoutTag)).toEqual({
      ok: false,
      error: { reason: "invalid-payload", path: "/idTag", constraint: "minOccurs" },
    });
    expect(refuse({ ...start, connectorId: "1" })).toEqual({
      ok: false,
      error: { reason: "invalid-payload", path: "/connectorId", constraint: "type" },
    });
    expect(refuse({ ...start, meterStart: 2 ** 31 })).toEqual({
      ok: false,
      error: { reason: "invalid-payload", path: "/meterStart", constraint: "type" },
    });
    expect(refuse({ ...start, meterStart: 1.5 })).toEqual({
      ok: false,
      error: { reason: "invalid-payload", path: "/meterStart", constraint: "type" },
    });
    expect(refuse({ ...start, idTag: "a\u0001b" })).toEqual({
      ok: false,
      error: { reason: "invalid-text", path: "/idTag", constraint: "type" },
    });
    expect(refuse([], "Heartbeat")).toEqual({
      ok: false,
      error: { reason: "invalid-payload", path: "", constraint: "type" },
    });
    expect(
      refuse(
        { connectorId: 1, meterValue: [{ timestamp: "2026-01-01T00:00:00Z", sampledValue: [{}] }] },
        "MeterValues",
      ),
    ).toEqual({
      ok: false,
      error: {
        reason: "invalid-payload",
        path: "/meterValue/0/sampledValue/0/value",
        constraint: "minOccurs",
      },
    });
    expect(
      refuse(
        { connectorId: 1, meterValue: [{ timestamp: "2026-01-01T00:00:00Z", sampledValue: [] }] },
        "MeterValues",
      ),
    ).toEqual({
      ok: false,
      error: {
        reason: "invalid-payload",
        path: "/meterValue/0/sampledValue",
        constraint: "minOccurs",
      },
    });
  });

  it("refuse an action that the peer's service does not have", () => {
    for (const [sender, action] of [
      ["station", "Reset"],
      ["csms", "Heartbeat"],
      ["station", "SignCertificate"],
      ["station", "toString"],
    ] as const) {
      expect(
        encodeSoapRequest(dialect, {
          sender: sender as "station",
          action: action as "Heartbeat",
          chargeBoxIdentity: "CP1",
          payload: {},
          addressing: { messageId: "m", to: CSMS_URL },
        }),
      ).toEqual({ ok: false, error: { reason: "unknown-action" } });
    }
  });

  it("refuse a header text that XML cannot carry", () => {
    expect(
      encodeSoapRequest(dialect, {
        sender: "station",
        action: "Heartbeat",
        chargeBoxIdentity: "CP\u0000",
        payload: {},
        addressing: { messageId: "m", to: CSMS_URL },
      }),
    ).toEqual({ ok: false, error: { reason: "invalid-text" } });
  });

  it("type the payload by action and the action by sender", () => {
    const addressing = { messageId: "m", to: CSMS_URL };
    encodeSoapRequest(dialect, {
      sender: "station",
      action: "Authorize",
      chargeBoxIdentity: "CP1",
      payload: { idTag: "T" },
      addressing,
    });
    encodeSoapRequest(dialect, {
      sender: "station",
      action: "Authorize",
      chargeBoxIdentity: "CP1",
      // @ts-expect-error idTag is a string
      payload: { idTag: 1 },
      addressing,
    });
    encodeSoapRequest(dialect, {
      sender: "station",
      // @ts-expect-error a station does not call Reset
      action: "Reset",
      chargeBoxIdentity: "CP1",
      payload: {} as never,
      addressing,
    });
    encodeSoapRequest(dialect, {
      sender: "station",
      // @ts-expect-error SignCertificate has no SOAP binding
      action: "SignCertificate",
      chargeBoxIdentity: "CP1",
      payload: {} as never,
      addressing,
    });
    encodeSoapResponse(dialect, {
      requester: "csms",
      action: "Reset",
      payload: { status: "Accepted" },
      addressing: { relatesTo: "m" },
    });
  });

  it("give the Content-Type of a SOAP 1.2 message with its action", () => {
    expect(soapContentType("/Heartbeat")).toBe(
      'application/soap+xml; charset=utf-8; action="/Heartbeat"',
    );
    expect(soapContentType('/a"b')).toBe('application/soap+xml; charset=utf-8; action="/a\\"b"');
  });
});

describe("decodeSoap", () => {
  it("reads a request and its WS-Addressing headers", () => {
    expect(
      decoded(
        request("<o:heartbeatRequest/>", {
          headers:
            "<o:chargeBoxIdentity>CP1</o:chargeBoxIdentity>" +
            '<a:Action s:mustUnderstand="1">/Heartbeat</a:Action>' +
            "<a:MessageID>urn:uuid:1</a:MessageID>" +
            `<a:From><a:Address>${STATION_URL}</a:Address></a:From>` +
            `<a:ReplyTo><a:Address>${STATION_URL}/reply</a:Address><a:ReferenceParameters/></a:ReplyTo>` +
            `<a:To>${CSMS_URL}</a:To>`,
        }),
      ),
    ).toEqual({
      kind: "request",
      action: "Heartbeat",
      sender: "station",
      chargeBoxIdentity: "CP1",
      addressing: {
        action: "/Heartbeat",
        messageId: "urn:uuid:1",
        to: CSMS_URL,
        from: STATION_URL,
        replyTo: `${STATION_URL}/reply`,
      },
      payload: {},
    });
  });

  it("reads prefixes, a default namespace, CDATA, comments, references and whitespace", () => {
    const text =
      '<?xml version="1.0" encoding="utf-8"?>\n<!-- a comment -->\n' +
      `<env:Envelope xmlns:env="${SOAP12_NAMESPACE}" xmlns:wsa="http://www.w3.org/2005/08/addressing">\n` +
      ' <env:Header>\n  <chargeBoxIdentity xmlns="urn://Ocpp/Cs/2015/10/">C&amp;P&#49;&#x32;</chargeBoxIdentity>\n' +
      "  <wsa:Action> /Authorize </wsa:Action>\n  <wsa:MessageID>m</wsa:MessageID>\n </env:Header>\n" +
      ' <env:Body>\n  <authorizeRequest xmlns="urn://Ocpp/Cs/2015/10/">\n' +
      "   <idTag><![CDATA[<tag>]]>&lt;</idTag>\n  </authorizeRequest>\n </env:Body>\n</env:Envelope>\n";
    expect(decoded(text)).toMatchObject({
      kind: "request",
      action: "Authorize",
      chargeBoxIdentity: "C&P12",
      payload: { idTag: "<tag><" },
    });
  });

  it("reads the XSD lexical forms of the numbers and booleans", () => {
    const status = (inner: string) =>
      decoded(
        request(
          `<o:getConfigurationResponse><o:configurationKey>${inner}</o:configurationKey></o:getConfigurationResponse>`,
          {
            namespace: CP,
            headers: "<a:Action>/GetConfigurationResponse</a:Action><a:RelatesTo>m</a:RelatesTo>",
          },
        ),
        "csms",
      );
    expect(status("<o:key>k</o:key><o:readonly> 1 </o:readonly>")).toMatchObject({
      payload: { configurationKey: [{ key: "k", readonly: true }] },
    });
    expect(
      status("<o:key>k</o:key><o:readonly>false</o:readonly><o:value> v </o:value>"),
    ).toMatchObject({
      payload: { configurationKey: [{ key: "k", readonly: false, value: " v " }] },
    });
    const connector = (text: string) =>
      decodeSoap(
        dialect,
        request(`<o:resetRequest><o:type>${text}</o:type></o:resetRequest>`, {
          namespace: CP,
          headers:
            "<o:chargeBoxIdentity>C</o:chargeBoxIdentity><a:Action>/Reset</a:Action><a:MessageID>m</a:MessageID>",
        }),
        { role: "station" },
      );
    expect(connector(" Hard ")).toMatchObject({ ok: true, value: { payload: { type: " Hard " } } });
    const start = (meterStart: string) =>
      decodeSoap(
        dialect,
        request(
          `<o:startTransactionRequest><o:connectorId>+1</o:connectorId><o:idTag>T</o:idTag><o:timestamp> 2026-12-12T20:00:00Z </o:timestamp><o:meterStart>${meterStart}</o:meterStart></o:startTransactionRequest>`,
          {
            headers:
              "<o:chargeBoxIdentity>C</o:chargeBoxIdentity><a:Action>/StartTransaction</a:Action><a:MessageID>m</a:MessageID>",
          },
        ),
        { role: "csms" },
      );
    expect(start("-0")).toMatchObject({
      ok: true,
      value: { payload: { connectorId: 1, meterStart: 0, timestamp: "2026-12-12T20:00:00Z" } },
    });
    for (const bad of ["1.0", "1e3", "", "2147483648", "0x1", "١"]) {
      expect(start(bad)).toEqual({
        ok: false,
        error: { reason: "invalid-body", faultCode: "Sender", path: "/meterStart" },
      });
    }
  });

  it("gives a refused request its reply addressing only when asked", () => {
    const unknown =
      `<s:Envelope ${S} xmlns:a="http://www.w3.org/2005/08/addressing"><s:Header>` +
      `<a:Action s:mustUnderstand="true">urn:example:Unknown</a:Action>` +
      `<a:MessageID>urn:uuid:1</a:MessageID></s:Header>` +
      `<s:Body><x:unknownRequest xmlns:x="urn:x"/></s:Body></s:Envelope>`;
    expect(decodeSoap(dialect, unknown, { role: "csms" })).toEqual({
      ok: false,
      error: { reason: "unknown-operation", faultCode: "Sender" },
    });
    expect(decodeSoap(dialect, unknown, { role: "csms", reply: true })).toEqual({
      ok: false,
      error: {
        reason: "unknown-operation",
        faultCode: "Sender",
        reply: { messageId: "urn:uuid:1", action: "urn:example:Unknown" },
      },
    });
    // Headers that do not read give no reply, and the refusal stays the same.
    const unread = unknown.replace("<a:MessageID>urn:uuid:1</a:MessageID>", "<a:MessageID/>");
    expect(decodeSoap(dialect, unread, { role: "csms", reply: true })).toEqual({
      ok: false,
      error: { reason: "unknown-operation", faultCode: "Sender" },
    });
    const bare = `<s:Envelope ${S}><s:Body><x:unknownRequest xmlns:x="urn:x"/></s:Body></s:Envelope>`;
    expect(decodeSoap(dialect, bare, { role: "csms", reply: true })).toEqual({
      ok: false,
      error: { reason: "unknown-operation", faultCode: "Sender" },
    });
  });

  it("writes the ProblemAction detail of an ActionNotSupported fault", () => {
    const fault = encodeSoapFault({
      code: "Sender",
      subcodes: [
        { namespace: "http://www.w3.org/2005/08/addressing", local: "ActionNotSupported" },
      ],
      reason: "Action not supported",
      action: WSA_ADDRESSING_FAULT_ACTION,
      addressing: { relatesTo: "urn:uuid:1" },
      problemAction: "urn:example:<Unknown>",
    });
    if (!fault.ok) throw new Error("not encoded");
    expect(fault.value).toContain(
      "<s:Detail><a:ProblemAction><a:Action>urn:example:&lt;Unknown&gt;</a:Action></a:ProblemAction></s:Detail>",
    );
    expect(decoded(fault.value, "station")).toMatchObject({
      kind: "fault",
      fault: { detail: true },
    });
    expect(encodeSoapFault({ code: "Sender", reason: "r", problemAction: "" })).toMatchObject({
      ok: false,
      error: { reason: "invalid-addressing", path: "ProblemAction" },
    });
  });

  it("reads a Fault addressed with an action the caller adds, and refuses it otherwise", () => {
    const extra = cxfFaultAction(dialect.services.csms, "Heartbeat");
    const fault = encodeSoapFault({
      code: "Sender",
      reason: "no",
      addressing: { relatesTo: "urn:uuid:1" },
    });
    if (!fault.ok) throw new Error("not encoded");
    const text = fault.value.replace(WSA_FAULT_ACTION, extra);
    expect(decodeSoap(dialect, text, { role: "station" })).toMatchObject({
      ok: false,
      error: { reason: "action-mismatch", path: "Action" },
    });
    expect(
      decodeSoap(dialect, text, { role: "station", faultActions: ["urn:other", extra] }),
    ).toMatchObject({ ok: true, value: { kind: "fault", addressing: { action: extra } } });
    // An added action is a Fault's only: a response addressed with it stays refused.
    const response = encodeSoapResponse(dialect, {
      requester: "station",
      action: "Heartbeat",
      payload: { currentTime: "2026-01-01T00:00:00Z" },
      addressing: { relatesTo: "urn:uuid:1" },
    });
    if (!response.ok) throw new Error("not encoded");
    expect(
      decodeSoap(dialect, response.value.replace("/HeartbeatResponse", extra), {
        role: "station",
        faultActions: [extra],
      }),
    ).toMatchObject({ ok: false, error: { reason: "action-mismatch" } });
  });

  it("refuses faultActions that are not an array of strings", () => {
    for (const faultActions of ["urn:x", [1], null]) {
      expect(() =>
        decodeSoap(dialect, "<x/>", {
          role: "station",
          faultActions: faultActions as unknown as string[],
        }),
      ).toThrow(new TypeError("faultActions must be an array of strings"));
    }
  });

  it("derives CXF's default fault action with '/' after a namespace that is no URN", () => {
    const service = { ...dialect.services.csms, namespace: "http://example.com/ocpp/" };
    expect(cxfFaultAction(service, "Heartbeat")).toBe(
      "http://example.com/ocpp/CentralSystemService/Heartbeat/Fault/SoapFault",
    );
    expect(cxfFaultAction({ ...service, namespace: "http://example.com/ocpp" }, "Heartbeat")).toBe(
      "http://example.com/ocpp/CentralSystemService/Heartbeat/Fault/SoapFault",
    );
  });

  it("writes the WS-Addressing fault action when asked, and no other", () => {
    const fault = encodeSoapFault({
      code: "Sender",
      reason: "Duplicate",
      action: WSA_ADDRESSING_FAULT_ACTION,
      addressing: { relatesTo: "urn:uuid:1" },
    });
    if (!fault.ok) throw new Error("not encoded");
    expect(decoded(fault.value, "station")).toMatchObject({
      kind: "fault",
      addressing: { action: WSA_ADDRESSING_FAULT_ACTION, relatesTo: "urn:uuid:1" },
    });
    expect(
      encodeSoapFault({
        code: "Sender",
        reason: "r",
        action: "urn:other" as typeof WSA_FAULT_ACTION,
        addressing: { relatesTo: "urn:uuid:1" },
      }),
    ).toEqual({ ok: false, error: { reason: "invalid-addressing", path: "Action" } });
  });

  it("reads a Fault, its subcodes and its addressing", () => {
    const fault = encodeSoapFault({
      code: "Sender",
      subcodes: [{ namespace: "urn://Ocpp/Cs/2015/10/", local: "IdentityMismatch" }],
      reason: "Identity <mismatch>",
      addressing: { relatesTo: "urn:uuid:1", messageId: "urn:uuid:2" },
    });
    if (!fault.ok) throw new Error("not encoded");
    expect(fault.value).toContain(
      `<a:Action s:mustUnderstand="true">${WSA_FAULT_ACTION}</a:Action>`,
    );
    for (const role of ["csms", "station"] as const) {
      const read = decoded(fault.value, role);
      expect(read).toEqual({
        kind: "fault",
        addressing: { action: WSA_FAULT_ACTION, relatesTo: "urn:uuid:1", messageId: "urn:uuid:2" },
        fault: {
          code: "Sender",
          subcodes: [{ namespace: "urn://Ocpp/Cs/2015/10/", local: "IdentityMismatch" }],
          reasons: [{ lang: "en", text: "Identity <mismatch>" }],
          detail: false,
        },
      });
      expect(isReplyTo({ messageId: "urn:uuid:1" }, read)).toBe(true);
    }
    const bare = encodeSoapFault({ code: "Receiver", reason: "Internal", lang: "fr" });
    expect(bare.ok && decoded(bare.value)).toEqual({
      kind: "fault",
      addressing: {},
      fault: {
        code: "Receiver",
        subcodes: [],
        reasons: [{ lang: "fr", text: "Internal" }],
        detail: false,
      },
    });
    expect(isReplyTo({ messageId: "m" }, bare.ok ? decoded(bare.value) : decoded(heartbeat))).toBe(
      false,
    );
    const detail =
      `<e:Envelope xmlns:e="${SOAP12_NAMESPACE}"><e:Body><e:Fault><e:Code><e:Value>e:MustUnderstand</e:Value>` +
      '<e:Subcode><e:Value xmlns:x="urn:x">x:One</e:Value><e:Subcode><e:Value xmlns:y="urn:y">y:Two</e:Value></e:Subcode></e:Subcode>' +
      '</e:Code><e:Reason><e:Text xml:lang="en">a</e:Text><e:Text xml:lang="de">b</e:Text></e:Reason>' +
      "<e:Node>n</e:Node><e:Detail><any/></e:Detail></e:Fault></e:Body></e:Envelope>";
    expect(decoded(detail)).toMatchObject({
      fault: {
        code: "MustUnderstand",
        subcodes: [
          { namespace: "urn:x", local: "One" },
          { namespace: "urn:y", local: "Two" },
        ],
        reasons: [
          { lang: "en", text: "a" },
          { lang: "de", text: "b" },
        ],
        detail: true,
      },
    });
  });

  it("refuses a Fault that SOAP 1.2 does not define", () => {
    const fault = (inside: string) =>
      refusal(`<s:Envelope ${S}><s:Body><s:Fault>${inside}</s:Fault></s:Body></s:Envelope>`);
    const reason = '<s:Reason><s:Text xml:lang="en">r</s:Text></s:Reason>';
    for (const inside of [
      reason,
      "<s:Code><s:Value>s:Sender</s:Value></s:Code>",
      `<s:Code><s:Value>s:Client</s:Value></s:Code>${reason}`,
      `<s:Code><s:Value>x:Sender</s:Value></s:Code>${reason}`,
      `<s:Code><s:Value>Sender</s:Value></s:Code>${reason}`,
      "<s:Code><s:Value>s:Sender</s:Value></s:Code><s:Reason><s:Text>r</s:Text></s:Reason>",
      "<s:Code><s:Value>s:Sender</s:Value></s:Code><s:Reason></s:Reason>",
    ]) {
      expect(fault(inside)).toEqual({ reason: "invalid-fault", faultCode: "Sender" });
    }
    expect(encodeSoapFault({ code: "Client" as "Sender", reason: "r" })).toEqual({
      ok: false,
      error: { reason: "invalid-text" },
    });
    expect(
      encodeSoapFault({
        code: "Sender",
        reason: "r",
        subcodes: [{ namespace: "urn:x", local: "a:b" }],
      }),
    ).toEqual({ ok: false, error: { reason: "invalid-text" } });
    expect(encodeSoapFault({ code: "Sender", reason: "\u0000" })).toEqual({
      ok: false,
      error: { reason: "invalid-text" },
    });
  });

  it("refuses unsafe XML before reading it, with a Sender fault", () => {
    const laughs =
      '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;">]>' +
      request("<o:heartbeatRequest>&lol2;</o:heartbeatRequest>");
    const external =
      '<!DOCTYPE s:Envelope [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>' +
      request("<o:authorizeRequest><o:idTag>&xxe;</o:idTag></o:authorizeRequest>");
    expect(refusal(laughs)).toEqual({ reason: "doctype", faultCode: "Sender" });
    expect(refusal(external)).toEqual({ reason: "doctype", faultCode: "Sender" });
    expect(
      refusal(request("<o:authorizeRequest><o:idTag>&xxe;</o:idTag></o:authorizeRequest>")),
    ).toEqual({
      reason: "entity",
      faultCode: "Sender",
    });
    expect(
      refusal(request("<o:authorizeRequest><o:idTag>&#0;</o:idTag></o:authorizeRequest>")),
    ).toEqual({
      reason: "entity",
      faultCode: "Sender",
    });
    expect(refusal(request("<o:heartbeatRequest/><?php echo 1 ?>"))).toEqual({
      reason: "processing-instruction",
      faultCode: "Sender",
    });
    expect(refusal(`${heartbeat}<?pi?>`)).toEqual({
      reason: "processing-instruction",
      faultCode: "Sender",
    });
    expect(refusal(heartbeat, "csms", { maxBytes: heartbeat.length - 1 })).toEqual({
      reason: "too-large",
      faultCode: "Sender",
    });
    expect(
      decodeSoap(dialect, heartbeat, { role: "csms", limits: { maxBytes: heartbeat.length } }).ok,
    ).toBe(true);
    // Counted in UTF-8 bytes, not in UTF-16 code units.
    const wide = request("<o:authorizeRequest><o:idTag>é</o:idTag></o:authorizeRequest>", {
      headers:
        "<o:chargeBoxIdentity>C</o:chargeBoxIdentity><a:Action>/Authorize</a:Action><a:MessageID>m</a:MessageID>",
    });
    expect(refusal(wide, "csms", { maxBytes: wide.length })).toEqual({
      reason: "too-large",
      faultCode: "Sender",
    });
    const deep = request(
      `<o:heartbeatRequest>${"<x>".repeat(100_000)}${"</x>".repeat(100_000)}</o:heartbeatRequest>`,
    );
    expect(refusal(deep, "csms", { maxBytes: 10_000_000 })).toEqual({
      reason: "too-deep",
      faultCode: "Sender",
    });
    // Envelope, Body, the request, a meterValue, a sampledValue, its value: 6.
    const meter = request(
      "<o:meterValuesRequest><o:connectorId>1</o:connectorId><o:meterValue><o:timestamp>2026-01-01T00:00:00Z</o:timestamp>" +
        "<o:sampledValue><o:value>1</o:value></o:sampledValue></o:meterValue></o:meterValuesRequest>",
      {
        headers:
          "<o:chargeBoxIdentity>C</o:chargeBoxIdentity><a:Action>/MeterValues</a:Action><a:MessageID>m</a:MessageID>",
      },
    );
    expect(decodeSoap(dialect, meter, { role: "csms", limits: { maxDepth: 6 } }).ok).toBe(true);
    expect(refusal(meter, "csms", { maxDepth: 5 })).toEqual({
      reason: "too-deep",
      faultCode: "Sender",
    });
  });

  it("refuses text that is not well-formed XML", () => {
    for (const text of [
      "",
      "not xml",
      heartbeat.slice(0, -5),
      `${heartbeat}${heartbeat}`,
      heartbeat.replace("</s:Body>", "</s:Bod>"),
      request('<o:heartbeatRequest a="1" a="2"/>'),
      request("<u:heartbeatRequest/>"),
      request('<o:heartbeatRequest u:a="1"/>'),
      "<a><!-- open",
      "<a><![CDATA[ open",
      "<a b='>",
    ]) {
      expect(refusal(text)).toEqual({ reason: "malformed-xml", faultCode: "Sender" });
    }
  });

  it("answers a SOAP 1.1 envelope, or one of no namespace, with VersionMismatch", () => {
    const soap11 = heartbeat.replace(SOAP12_NAMESPACE, "http://schemas.xmlsoap.org/soap/envelope/");
    expect(refusal(soap11)).toEqual({ reason: "version-mismatch", faultCode: "VersionMismatch" });
    expect(refusal(heartbeat.replace(SOAP12_NAMESPACE, "urn:other"))).toEqual({
      reason: "version-mismatch",
      faultCode: "VersionMismatch",
    });
    expect(refusal("<Envelope/>")).toEqual({
      reason: "version-mismatch",
      faultCode: "VersionMismatch",
    });
  });

  it("refuses a document that is not one envelope with an optional header and one body entry", () => {
    for (const text of [
      "<root/>",
      `<s:Envelope ${S}/>`,
      `<s:Envelope ${S}><s:Header/></s:Envelope>`,
      `<s:Envelope ${S}><s:Body/></s:Envelope>`,
      `<s:Envelope ${S}><s:Body/><s:Header/></s:Envelope>`,
      `<s:Envelope ${S}><s:Body><a/><b/></s:Body></s:Envelope>`,
      `<s:Envelope ${S}><s:Body><a/></s:Body><s:Body/></s:Envelope>`,
      `<s:Envelope ${S}>text<s:Body><a/></s:Body></s:Envelope>`,
      `<s:Envelope ${S}><s:Header>text</s:Header><s:Body><a/></s:Body></s:Envelope>`,
      `<s:Envelope ${S}><s:Body>text<a/></s:Body></s:Envelope>`,
    ]) {
      expect(refusal(text)).toEqual({ reason: "not-an-envelope", faultCode: "Sender" });
    }
  });

  it("refuses a header block marked mustUnderstand that it does not understand, and ignores others", () => {
    const withBlock = (block: string) =>
      request("<o:heartbeatRequest/>", {
        headers:
          block +
          "<o:chargeBoxIdentity>CP1</o:chargeBoxIdentity><a:Action>/Heartbeat</a:Action><a:MessageID>m</a:MessageID>",
      });
    expect(refusal(withBlock('<x:Security xmlns:x="urn:x" s:mustUnderstand="true"/>'))).toEqual({
      reason: "header-not-understood",
      faultCode: "MustUnderstand",
      path: "Security",
    });
    expect(refusal(withBlock('<a:ReferenceParameters s:mustUnderstand="1"/>'))).toMatchObject({
      reason: "header-not-understood",
    });
    expect(
      decodeSoap(dialect, withBlock('<x:Trace xmlns:x="urn:x" s:mustUnderstand="false"/>'), {
        role: "csms",
      }).ok,
    ).toBe(true);
    expect(
      decodeSoap(dialect, withBlock('<x:Trace xmlns:x="urn:x" mustUnderstand="true"/>'), {
        role: "csms",
      }).ok,
    ).toBe(true);
    // The station's identity header, in the namespace of the CSMS's service only.
    const foreign = request("<o:heartbeatRequest/>", {
      headers:
        '<p:chargeBoxIdentity xmlns:p="urn://Ocpp/Cp/2015/10/" s:mustUnderstand="true">CP1</p:chargeBoxIdentity>' +
        "<a:Action>/Heartbeat</a:Action><a:MessageID>m</a:MessageID>",
    });
    expect(refusal(foreign)).toMatchObject({
      reason: "header-not-understood",
      path: "chargeBoxIdentity",
    });
  });

  it("refuses a request without the headers it owes, or with one twice", () => {
    const headers = {
      identity: "<o:chargeBoxIdentity>CP1</o:chargeBoxIdentity>",
      action: "<a:Action>/Heartbeat</a:Action>",
      id: "<a:MessageID>m</a:MessageID>",
    };
    const without = (omit: keyof typeof headers) =>
      request("<o:heartbeatRequest/>", {
        headers: Object.entries(headers)
          .filter(([key]) => key !== omit)
          .map(([, value]) => value)
          .join(""),
      });
    expect(refusal(without("identity"))).toEqual({
      reason: "invalid-header",
      faultCode: "Sender",
      path: "chargeBoxIdentity",
    });
    expect(refusal(without("action"))).toEqual({
      reason: "invalid-header",
      faultCode: "Sender",
      path: "Action",
    });
    expect(refusal(without("id"))).toEqual({
      reason: "invalid-header",
      faultCode: "Sender",
      path: "MessageID",
    });
    expect(
      refusal(
        request("<o:heartbeatRequest/>", { headers: "" }).replace("<s:Header></s:Header>", ""),
      ),
    ).toMatchObject({
      reason: "invalid-header",
      path: "Action",
    });
    for (const [twice, path] of [
      [headers.id, "MessageID"],
      [headers.identity, "chargeBoxIdentity"],
    ] as const) {
      expect(
        refusal(
          request("<o:heartbeatRequest/>", { headers: Object.values(headers).join("") + twice }),
        ),
      ).toEqual({ reason: "invalid-header", faultCode: "Sender", path });
    }
    for (const [block, path] of [
      ["<a:MessageID> </a:MessageID>", "MessageID"],
      ["<a:MessageID><x/></a:MessageID>", "MessageID"],
      ["<a:From>text</a:From>", "From"],
      ["<a:From><a:Address> </a:Address></a:From>", "From"],
      ["<a:ReplyTo><x/></a:ReplyTo>", "ReplyTo"],
      ["<a:ReplyTo><a:Address>u</a:Address><a:Address>v</a:Address></a:ReplyTo>", "ReplyTo"],
      ["<o:chargeBoxIdentity>CP1</o:chargeBoxIdentity>", "chargeBoxIdentity"],
    ] as const) {
      const text = request("<o:heartbeatRequest/>", {
        headers:
          headers.action +
          (block.startsWith("<a:MessageID") ? "" : headers.id) +
          block +
          headers.identity,
      });
      expect(refusal(text)).toEqual({ reason: "invalid-header", faultCode: "Sender", path });
    }
  });

  it("refuses a response without RelatesTo, or related otherwise than as a reply", () => {
    const response = (headers: string) =>
      request(
        "<o:heartbeatResponse><o:currentTime>2026-12-12T20:00:00Z</o:currentTime></o:heartbeatResponse>",
        { headers },
      );
    expect(refusal(response("<a:Action>/HeartbeatResponse</a:Action>"), "station")).toEqual({
      reason: "invalid-header",
      faultCode: "Sender",
      path: "RelatesTo",
    });
    expect(
      refusal(
        response(
          '<a:Action>/HeartbeatResponse</a:Action><a:RelatesTo RelationshipType="urn:other">m</a:RelatesTo>',
        ),
        "station",
      ),
    ).toMatchObject({ reason: "invalid-header", path: "RelatesTo" });
    expect(
      decoded(
        response(
          '<a:Action>/HeartbeatResponse</a:Action><a:RelatesTo RelationshipType="http://www.w3.org/2005/08/addressing/reply">m</a:RelatesTo><a:To>x</a:To><a:MessageID>r</a:MessageID>',
        ),
        "station",
      ),
    ).toMatchObject({ kind: "response", addressing: { relatesTo: "m", to: "x", messageId: "r" } });
  });

  it("refuses an action that is not the body's, and an operation of the other side", () => {
    expect(
      refusal(
        request("<o:heartbeatRequest/>", {
          headers:
            "<o:chargeBoxIdentity>C</o:chargeBoxIdentity><a:Action>/Authorize</a:Action><a:MessageID>m</a:MessageID>",
        }),
      ),
    ).toEqual({ reason: "action-mismatch", faultCode: "Sender", path: "Action" });
    // A CSMS never reads a request to a station's service, nor a station a Heartbeat request.
    expect(
      refusal(request("<o:resetRequest><o:type>Hard</o:type></o:resetRequest>", { namespace: CP })),
    ).toEqual({
      reason: "unknown-operation",
      faultCode: "Sender",
    });
    expect(refusal(heartbeat, "station")).toEqual({
      reason: "unknown-operation",
      faultCode: "Sender",
    });
    expect(refusal(request("<o:heartbeatResponse/>"))).toMatchObject({
      reason: "unknown-operation",
    });
    expect(refusal(request("<o:signCertificateRequest/>"))).toMatchObject({
      reason: "unknown-operation",
    });
    expect(
      refusal(request('<x:heartbeatRequest xmlns:x="urn://Ocpp/Cs/2012/06/"/>')),
    ).toMatchObject({
      reason: "unknown-operation",
    });
  });

  it("refuses a body outside the WSDL's sequence, naming where", () => {
    const authorize = (inner: string) =>
      refusal(
        request(`<o:authorizeRequest>${inner}</o:authorizeRequest>`, {
          headers:
            "<o:chargeBoxIdentity>C</o:chargeBoxIdentity><a:Action>/Authorize</a:Action><a:MessageID>m</a:MessageID>",
        }),
      );
    expect(authorize("")).toEqual({ reason: "invalid-body", faultCode: "Sender", path: "/idTag" });
    expect(authorize("<o:idTag>a</o:idTag><o:idTag>b</o:idTag>")).toMatchObject({ path: "/idTag" });
    expect(authorize("<o:idTag>a</o:idTag><o:extra/>")).toMatchObject({ path: "" });
    expect(authorize("<o:idTag><o:x/></o:idTag>")).toMatchObject({ path: "/idTag" });
    expect(authorize('<o:idTag a="1">t</o:idTag>')).toMatchObject({ path: "/idTag" });
    expect(authorize('<x:idTag xmlns:x="urn:x">t</x:idTag>')).toMatchObject({ path: "/idTag" });
    expect(authorize("text<o:idTag>t</o:idTag>")).toMatchObject({ path: "" });
    const start = (inner: string) =>
      refusal(
        request(`<o:startTransactionRequest>${inner}</o:startTransactionRequest>`, {
          headers:
            "<o:chargeBoxIdentity>C</o:chargeBoxIdentity><a:Action>/StartTransaction</a:Action><a:MessageID>m</a:MessageID>",
        }),
      );
    // In the wrong order: idTag before connectorId.
    expect(
      start(
        "<o:idTag>T</o:idTag><o:connectorId>1</o:connectorId><o:timestamp>2026-01-01T00:00:00Z</o:timestamp><o:meterStart>0</o:meterStart>",
      ),
    ).toMatchObject({ reason: "invalid-body", path: "/connectorId" });
    const meter = (inner: string) =>
      refusal(
        request(
          `<o:meterValuesRequest><o:connectorId>1</o:connectorId>${inner}</o:meterValuesRequest>`,
          {
            headers:
              "<o:chargeBoxIdentity>C</o:chargeBoxIdentity><a:Action>/MeterValues</a:Action><a:MessageID>m</a:MessageID>",
          },
        ),
      );
    expect(
      meter(
        "<o:meterValue><o:timestamp>2026-01-01T00:00:00Z</o:timestamp><o:sampledValue/></o:meterValue>",
      ),
    ).toEqual({
      reason: "invalid-body",
      faultCode: "Sender",
      path: "/meterValue/0/sampledValue/0/value",
    });
    expect(
      meter(
        "<o:meterValue><o:timestamp>2026-01-01T00:00:00Z</o:timestamp><o:sampledValue><o:value>1</o:value></o:sampledValue></o:meterValue>" +
          "<o:meterValue><o:timestamp>2026-01-01T00:00:00Z</o:timestamp><o:sampledValue><o:value>1</o:value><o:context>Trigger</o:context><o:unknown/></o:sampledValue></o:meterValue>",
      ),
    ).toMatchObject({ path: "/meterValue/1/sampledValue/0" });
  });

  it("never puts a value of the message in a failure", () => {
    const secret = "s3cr3t-value";
    const texts = [
      request(
        `<o:authorizeRequest><o:idTag>${secret}</o:idTag><o:${secret}/></o:authorizeRequest>`,
        {
          headers:
            "<o:chargeBoxIdentity>C</o:chargeBoxIdentity><a:Action>/Authorize</a:Action><a:MessageID>m</a:MessageID>",
        },
      ),
      request(`<o:heartbeatRequest/>`, { headers: `<a:Action>/${secret}</a:Action>` }),
      `<${secret}/>`,
    ];
    for (const text of texts) expect(JSON.stringify(refusal(text))).not.toContain(secret);
  });

  it("reads the remaining forms the policy allows, and refuses their neighbours", () => {
    // A byte order mark, characters beyond the BMP and in the private use area, empty CDATA.
    const idTag = (inner: string, prefix = "") =>
      decodeSoap(
        dialect,
        prefix +
          request(`<o:authorizeRequest><o:idTag>${inner}</o:idTag></o:authorizeRequest>`, {
            headers:
              "<o:chargeBoxIdentity>C</o:chargeBoxIdentity><a:Action>/Authorize</a:Action><a:MessageID>m</a:MessageID>",
          }),
        { role: "csms" },
      );
    expect(idTag("\u{1F600}&#xE000;<![CDATA[]]>", "\uFEFF")).toMatchObject({
      ok: true,
      value: { payload: { idTag: "\u{1F600}\uE000" }, addressing: { messageId: "m" } },
    });
    expect(idTag("&#xFFFE;")).toEqual({
      ok: false,
      error: { reason: "entity", faultCode: "Sender" },
    });
    expect(idTag("&#x110000;")).toEqual({
      ok: false,
      error: { reason: "entity", faultCode: "Sender" },
    });
    expect(refusal(request('<o:heartbeatRequest x="&bad;"/>'))).toEqual({
      reason: "entity",
      faultCode: "Sender",
    });
    expect(refusal(request('<o:heartbeatRequest xmlns:p=""/>'))).toEqual({
      reason: "malformed-xml",
      faultCode: "Sender",
    });
    // A FaultTo is understood and not read; only its address is checked.
    const faultTo = request("<o:heartbeatRequest/>", {
      headers:
        "<o:chargeBoxIdentity>C</o:chargeBoxIdentity><a:Action>/Heartbeat</a:Action><a:MessageID>m</a:MessageID>" +
        '<a:FaultTo s:mustUnderstand="true"><a:Address>u</a:Address></a:FaultTo>',
    });
    expect(decoded(faultTo)).toMatchObject({
      addressing: { action: "/Heartbeat", messageId: "m" },
    });
    expect(decoded(faultTo)).not.toHaveProperty("addressing.replyTo");
  });

  it("refuses a received dateTime whose date does not exist", () => {
    const encoded = encodeSoapRequest(dialect, {
      sender: "station",
      action: "MeterValues",
      chargeBoxIdentity: "CP1",
      payload: {
        connectorId: 1,
        meterValue: [{ timestamp: "2024-02-29T00:00:00Z", sampledValue: [{ value: "1" }] }],
      },
      addressing: { messageId: "m", from: STATION_URL, to: CSMS_URL },
    } as never);
    if (!encoded.ok) throw new Error("not encoded");
    expect(decoded(encoded.value)).toBeDefined();
    for (const bad of ["2026-02-29T00:00:00Z", "2026-02-31T00:00:00Z", "0000-01-01T00:00:00Z"]) {
      expect(refusal(encoded.value.replace("2024-02-29T00:00:00Z", bad))).toEqual({
        reason: "invalid-body",
        faultCode: "Sender",
        path: "/meterValue/0/timestamp",
      });
    }
  });

  it("reads a response with its To, and refuses decimals and booleans outside their lexical space", () => {
    const encoded = encodeSoapResponse(dialect, {
      requester: "csms",
      action: "GetCompositeSchedule",
      payload: {
        status: "Accepted",
        chargingSchedule: {
          chargingRateUnit: "A",
          chargingSchedulePeriod: [{ startPeriod: 0, limit: 6 }],
        },
      },
      addressing: { relatesTo: "m", to: CSMS_URL },
    });
    if (!encoded.ok) throw new Error("not encoded");
    expect(decoded(encoded.value)).toMatchObject({ addressing: { relatesTo: "m", to: CSMS_URL } });
    for (const [bad, path] of [
      ["1e2", "/chargingSchedule/chargingSchedulePeriod/0/limit"],
      [`1${"0".repeat(400)}`, "/chargingSchedule/chargingSchedulePeriod/0/limit"],
    ] as const) {
      expect(
        refusal(encoded.value.replace("<o:limit>6</o:limit>", `<o:limit>${bad}</o:limit>`)),
      ).toEqual({ reason: "invalid-body", faultCode: "Sender", path });
    }
    const configuration = (readonly: string) =>
      refusal(
        request(
          `<o:getConfigurationResponse><o:configurationKey><o:key>k</o:key><o:readonly>${readonly}</o:readonly></o:configurationKey></o:getConfigurationResponse>`,
          {
            namespace: CP,
            headers: "<a:Action>/GetConfigurationResponse</a:Action><a:RelatesTo>m</a:RelatesTo>",
          },
        ),
      );
    expect(configuration("yes")).toEqual({
      reason: "invalid-body",
      faultCode: "Sender",
      path: "/configurationKey/0/readonly",
    });
    for (const [payload, path] of [
      [
        {
          status: "Accepted",
          chargingSchedule: {
            chargingRateUnit: "A",
            chargingSchedulePeriod: [{ startPeriod: 0, limit: "6" }],
          },
        },
        "/chargingSchedule/chargingSchedulePeriod/0/limit",
      ],
      [
        {
          status: "Accepted",
          chargingSchedule: {
            chargingRateUnit: "A",
            chargingSchedulePeriod: [{ startPeriod: 0, limit: Infinity }],
          },
        },
        "/chargingSchedule/chargingSchedulePeriod/0/limit",
      ],
    ] as const) {
      expect(
        encodeSoapResponse(dialect, {
          requester: "csms",
          action: "GetCompositeSchedule",
          payload: payload as never,
          addressing: { relatesTo: "m" },
        }),
      ).toEqual({ ok: false, error: { reason: "invalid-payload", path, constraint: "type" } });
    }
    expect(
      encodeSoapResponse(dialect, {
        requester: "csms",
        action: "GetConfiguration",
        payload: { configurationKey: [{ key: "k", readonly: "true" }] } as never,
        addressing: { relatesTo: "m" },
      }),
    ).toEqual({
      ok: false,
      error: {
        reason: "invalid-payload",
        path: "/configurationKey/0/readonly",
        constraint: "type",
      },
    });
    expect(
      encodeSoapResponse(dialect, {
        requester: "station",
        action: "Reset" as "Heartbeat",
        payload: {} as never,
        addressing: { relatesTo: "m" },
      }),
    ).toEqual({ ok: false, error: { reason: "unknown-action" } });
  });

  it("refuses a Fault with a code or a reason twice, or with markup in its texts", () => {
    const reason = '<s:Reason><s:Text xml:lang="en">r</s:Text></s:Reason>';
    const code = "<s:Code><s:Value>s:Sender</s:Value></s:Code>";
    const fault = (inside: string) =>
      decodeSoap(
        dialect,
        `<s:Envelope ${S}><s:Body><s:Fault>${inside}</s:Fault></s:Body></s:Envelope>`,
        {
          role: "csms",
        },
      );
    for (const inside of [
      code + code + reason,
      code + reason + reason,
      "<s:Code><s:Value>s:Sender<x/></s:Value></s:Code>" + reason,
      "<s:Code></s:Code>" + reason,
      code + '<s:Reason><s:Text xml:lang="en">r<x/></s:Text></s:Reason>',
    ]) {
      expect(fault(inside)).toEqual({
        ok: false,
        error: { reason: "invalid-fault", faultCode: "Sender" },
      });
    }
    expect(
      fault(`<s:Code><s:Value xmlns="${SOAP12_NAMESPACE}">Receiver</s:Value></s:Code>${reason}`),
    ).toMatchObject({
      ok: true,
      value: { fault: { code: "Receiver" } },
    });
  });

  it("throws a TypeError on a limit or a role that is not one", () => {
    for (const limits of [{ maxBytes: 0 }, { maxDepth: 1.5 }, { maxBytes: Number.NaN }]) {
      expect(() => decodeSoap(dialect, heartbeat, { role: "csms", limits })).toThrow(TypeError);
    }
    expect(() => decodeSoap(dialect, heartbeat, { role: "lab" as "csms" })).toThrow(TypeError);
  });
});
