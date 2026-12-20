// The codec on the OCPP 1.2 and 1.5 dialects (#55): every operation both ways,
// the WS-Addressing default actions of the 1.2 responses, and the character
// content with attributes of a 1.5 meter value.
import { describe, expect, it } from "vite-plus/test";
import {
  SOAP12_NAMESPACE,
  decodeSoap,
  encodeSoapRequest,
  encodeSoapResponse,
  validateSoapPayload,
  type SoapDialect,
  type SoapService,
} from "../src/index.js";
import { dialect as dialect12 } from "../src/v12.js";
import { dialect as dialect15 } from "../src/v15.js";

const CSMS_URL = "http://csms.example/ocpp";
const STATION_URL = "http://station.example/ocpp";

// A payload with every member of a type, lists of two items.
const SAMPLE = {
  string: "a<&>\"'\t\nb",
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

const decoded = (of: SoapDialect, text: string, role: "csms" | "station") => {
  const result = decodeSoap(of, text, { role });
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
  return result.value;
};

for (const of of [dialect12, dialect15]) {
  describe(`the OCPP ${of.version} dialect`, () => {
    for (const role of ["csms", "station"] as const) {
      const service = of.services[role];
      const sender = role === "csms" ? "station" : "csms";
      for (const [action, operation] of Object.entries(service.operations)) {
        for (const fill of [sample, minimal]) {
          it(`round-trips a ${fill.name} ${action} to the ${role}'s service, both ways`, () => {
            const payload = fill(service, operation.request.type);
            const call = encodeSoapRequest(of, {
              sender,
              action: action as "Heartbeat",
              chargeBoxIdentity: "CP1",
              payload: payload as never,
              addressing: {
                messageId: `urn:uuid:${action}`,
                to: role === "csms" ? CSMS_URL : STATION_URL,
              },
            });
            if (!call.ok) throw new Error(JSON.stringify(call.error));
            expect(call.value).toContain(`xmlns:o="${service.namespace}"`);
            expect(decoded(of, call.value, role)).toMatchObject({
              kind: "request",
              action,
              sender,
              payload,
            });
            const answer = fill(service, operation.response.type);
            const reply = encodeSoapResponse(of, {
              requester: sender,
              action: action as "Heartbeat",
              payload: answer as never,
              addressing: { relatesTo: `urn:uuid:${action}` },
            });
            if (!reply.ok) throw new Error(JSON.stringify(reply.error));
            expect(decoded(of, reply.value, sender)).toEqual({
              kind: "response",
              action,
              addressing: { action: operation.response.action, relatesTo: `urn:uuid:${action}` },
              payload: answer,
            });
          });
        }
      }
    }
  });
}

const S = `xmlns:s="${SOAP12_NAMESPACE}"`;
const A = `xmlns:a="http://www.w3.org/2005/08/addressing"`;
const meterValues = (values: string) =>
  `<s:Envelope ${S} ${A} xmlns:o="urn://Ocpp/Cs/2012/06/"><s:Header>` +
  "<o:chargeBoxIdentity>CP1</o:chargeBoxIdentity>" +
  '<a:Action s:mustUnderstand="true">/MeterValues</a:Action>' +
  '<a:MessageID s:mustUnderstand="true">urn:uuid:1</a:MessageID>' +
  `<a:To s:mustUnderstand="true">${CSMS_URL}</a:To>` +
  "</s:Header><s:Body><o:meterValuesRequest><o:connectorId>1</o:connectorId>" +
  `<o:values><o:timestamp>2026-12-19T12:00:00Z</o:timestamp>${values}</o:values>` +
  "</o:meterValuesRequest></s:Body></s:Envelope>";
const readValues = (values: string) => decodeSoap(dialect15, meterValues(values), { role: "csms" });

describe("a 1.5 meter value", () => {
  it("is written as text with its attributes, in the order of the WSDL", () => {
    const encoded = encodeSoapRequest(dialect15, {
      sender: "station",
      action: "MeterValues",
      chargeBoxIdentity: "CP1",
      payload: {
        connectorId: 1,
        values: [
          {
            timestamp: "2026-12-19T12:00:00Z",
            value: [
              { unit: "kWh", value: "12.5", measurand: "Energy.Active.Import.Register" },
              { value: " 3 " },
            ],
          },
        ],
      },
      addressing: { messageId: "m", to: CSMS_URL },
    });
    expect(encoded.ok && /<o:values>.*<\/o:values>/.exec(encoded.value)?.[0]).toBe(
      "<o:values><o:timestamp>2026-12-19T12:00:00Z</o:timestamp>" +
        '<o:value measurand="Energy.Active.Import.Register" unit="kWh">12.5</o:value>' +
        "<o:value> 3 </o:value></o:values>",
    );
  });

  it("reads its attributes unqualified, its text as written, and keeps a quoted tab", () => {
    const read = readValues(
      '<o:value context="Sample.Clock" format="Raw">1</o:value>' +
        "<o:value location='Body'>&lt;2&#9;</o:value>",
    );
    expect(read.ok && read.value.kind === "request" && read.value.payload).toEqual({
      connectorId: 1,
      values: [
        {
          timestamp: "2026-12-19T12:00:00Z",
          value: [
            { value: "1", context: "Sample.Clock", format: "Raw" },
            { value: "<2\t", location: "Body" },
          ],
        },
      ],
    });
  });

  it("refuses an attribute the WSDL has not, a qualified one, and a child element, naming the element only", () => {
    for (const [values, path] of [
      ['<o:value phase="L1">1</o:value>', "/values/0/value/0"],
      ['<o:value o:unit="Wh">1</o:value>', "/values/0/value/0"],
      ["<o:value>1<o:unit>Wh</o:unit></o:value>", "/values/0/value/0"],
    ] as const) {
      expect(readValues(values)).toEqual({
        ok: false,
        error: expect.objectContaining({ reason: "invalid-body", path }),
      });
    }
  });

  it("refuses a value that is not text or not an object, naming the member", () => {
    const write = (value: unknown) =>
      encodeSoapRequest(dialect15, {
        sender: "station",
        action: "MeterValues",
        chargeBoxIdentity: "CP1",
        payload: {
          connectorId: 1,
          values: [{ timestamp: "2026-12-19T12:00:00Z", value: [value] }],
        } as never,
        addressing: { messageId: "m", to: CSMS_URL },
      });
    expect(write({ value: 1 })).toMatchObject({
      ok: false,
      error: { reason: "invalid-payload", path: "/values/0/value/0/value", constraint: "type" },
    });
    expect(write({ unit: "Wh" })).toMatchObject({
      ok: false,
      error: {
        reason: "invalid-payload",
        path: "/values/0/value/0/value",
        constraint: "minOccurs",
      },
    });
    expect(write({ value: "1", unit: "\u0001" })).toMatchObject({
      ok: false,
      error: { reason: "invalid-text", path: "/values/0/value/0/unit" },
    });
    expect(write({ value: "1", phase: "L1" })).toMatchObject({
      ok: false,
      error: { reason: "invalid-payload", path: "/values/0/value/0/phase", constraint: "element" },
    });
  });
});

describe("validateSoapPayload on the legacy dialects", () => {
  const meter = (value: Record<string, unknown>) =>
    validateSoapPayload(
      dialect15,
      { requester: "station", action: "MeterValues", kind: "request" },
      { connectorId: 1, values: [{ timestamp: "2026-12-19T12:00:00Z", value: [value] }] },
    );

  it("checks the enumeration of an attribute and the presence of the text", () => {
    expect(meter({ value: "1", unit: "kWh", context: "Sample.Clock" })).toEqual({
      ok: true,
      value: undefined,
    });
    expect(meter({ value: "1", unit: "Celcius" })).toEqual({
      ok: false,
      error: {
        reason: "invalid-payload",
        constraint: "enumeration",
        path: "/values/0/value/0/unit",
      },
    });
    expect(meter({ unit: "Wh" })).toMatchObject({
      ok: false,
      error: { constraint: "minOccurs", path: "/values/0/value/0/value" },
    });
  });

  it("refuses on 1.2 SOAP the connectorId that the WSDL has not", () => {
    const target = {
      requester: "csms",
      action: "RemoteStartTransaction",
      kind: "request",
    } as const;
    expect(validateSoapPayload(dialect12, target, { idTag: "T" })).toEqual({
      ok: true,
      value: undefined,
    });
    expect(validateSoapPayload(dialect12, target, { idTag: "T", connectorId: 1 })).toMatchObject({
      ok: false,
      error: { reason: "invalid-payload", path: "/connectorId" },
    });
  });
});

describe("character content with attributes of a hand-written dialect", () => {
  // A required integer attribute, which no OCPP WSDL has: the reader checks
  // its presence and its lexical form as it checks an element's.
  const csms: SoapService = {
    namespace: "urn:example",
    portType: "Csms",
    operations: {
      Op: {
        request: { element: "opRequest", type: "OpRequest", action: "/Op" },
        response: { element: "opResponse", type: "OpResponse", action: "/OpResponse" },
      },
    },
    types: {
      "OpRequest/reading": [
        { name: "value", type: "string", text: true },
        { name: "scale", type: "integer", attribute: true },
      ],
      OpRequest: [{ name: "reading", type: "OpRequest/reading" }],
      OpResponse: [],
    },
  };
  const custom = {
    version: "1.5",
    services: { csms, station: { ...csms, operations: {}, types: {} } },
  } as unknown as SoapDialect<"1.5">;
  const read = (reading: string) =>
    decodeSoap(
      custom,
      `<s:Envelope ${S} ${A} xmlns:o="urn:example"><s:Header>` +
        "<o:chargeBoxIdentity>CP1</o:chargeBoxIdentity>" +
        '<a:Action s:mustUnderstand="true">/Op</a:Action>' +
        '<a:MessageID s:mustUnderstand="true">urn:uuid:1</a:MessageID>' +
        `<a:To s:mustUnderstand="true">${CSMS_URL}</a:To>` +
        `</s:Header><s:Body><o:opRequest>${reading}</o:opRequest></s:Body></s:Envelope>`,
      { role: "csms" },
    );

  it("reads a required attribute by its type", () => {
    const value = read('<o:reading scale=" 3 ">x</o:reading>');
    expect(value.ok && value.value.kind === "request" && value.value.payload).toEqual({
      reading: { value: "x", scale: 3 },
    });
  });

  it("refuses a required attribute that is missing or outside its lexical space", () => {
    expect(read("<o:reading>x</o:reading>")).toMatchObject({
      ok: false,
      error: { reason: "invalid-body", path: "/reading/scale" },
    });
    expect(read('<o:reading scale="3.5">x</o:reading>')).toMatchObject({
      ok: false,
      error: { reason: "invalid-body", path: "/reading/scale" },
    });
  });
});
