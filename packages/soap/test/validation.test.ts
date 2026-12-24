// The OCPP-S validation of a payload (#325): the WSDL decides, not the JSON
// schema of OCPP-J. Each divergence of docs/soap.md is checked both ways, against
// the OCPP-J validator, which stays as it is.
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { createValidator } from "../../sdk/src/validation/index.js";
import { schemas } from "../../sdk/src/validation/v16.js";
import { assertProperty, PROPERTY_TEST_TIMEOUT } from "../../sdk/test/property-settings.js";
import {
  decodeSoap,
  encodeSoapRequest,
  encodeSoapResponse,
  validateSoapPayload,
  type SoapField,
  type SoapService,
} from "../src/index.js";
import { dialect } from "../src/v16.js";

type Role = "csms" | "station";
const peerOf = (role: Role): Role => (role === "csms" ? "station" : "csms");
const json = createValidator({ version: "1.6", schemas });
const soap = (action: string, kind: "request" | "response", payload: unknown, requester: Role) =>
  validateSoapPayload(dialect, { requester, action, kind }, payload);

const sampledValue = { value: "1" };
const meterValue = { timestamp: "2026-01-01T00:00:00Z", sampledValue: [sampledValue] };
const meterValues = (extra: Record<string, unknown> = {}) => ({ connectorId: 1, ...extra });
const invalid = (constraint: string, path: string) => ({
  ok: false,
  error: { reason: "invalid-payload", constraint, path },
});

describe("the divergences of the 1.6 WSDLs from the JSON schemas", () => {
  it("accepts a MeterValues request without meterValue, which OCPP-J refuses", () => {
    expect(soap("MeterValues", "request", meterValues(), "station")).toEqual({
      ok: true,
      value: undefined,
    });
    expect(json.validate("MeterValues", "request", meterValues()).ok).toBe(false);
  });

  it("refuses an empty required list, which OCPP-J accepts", () => {
    const payload = meterValues({ meterValue: [{ ...meterValue, sampledValue: [] }] });
    expect(soap("MeterValues", "request", payload, "station")).toEqual(
      invalid("minOccurs", "/meterValue/0/sampledValue"),
    );
    expect(json.validate("MeterValues", "request", payload).ok).toBe(true);
    const schedule = { chargingRateUnit: "W", chargingSchedulePeriod: [] };
    expect(
      soap(
        "GetCompositeSchedule",
        "response",
        { status: "Accepted", chargingSchedule: schedule },
        "csms",
      ),
    ).toEqual(invalid("minOccurs", "/chargingSchedule/chargingSchedulePeriod"));
  });

  it("refuses the unit Celcius, which OCPP-J accepts, and accepts Celsius", () => {
    const of = (unit: string) =>
      meterValues({ meterValue: [{ ...meterValue, sampledValue: [{ value: "1", unit }] }] });
    expect(soap("MeterValues", "request", of("Celcius"), "station")).toEqual(
      invalid("enumeration", "/meterValue/0/sampledValue/0/unit"),
    );
    expect(json.validate("MeterValues", "request", of("Celcius")).ok).toBe(true);
    expect(soap("MeterValues", "request", of("Celsius"), "station").ok).toBe(true);
  });

  it("refuses an integer outside xsd:int, which OCPP-J accepts", () => {
    expect(
      soap("MeterValues", "request", meterValues({ connectorId: 2 ** 31 }), "station"),
    ).toEqual(invalid("type", "/connectorId"));
    expect(
      json.validate("MeterValues", "request", { connectorId: 2 ** 31, meterValue: [meterValue] })
        .ok,
    ).toBe(true);
    expect(
      soap("MeterValues", "request", meterValues({ connectorId: -(2 ** 31) }), "station").ok,
    ).toBe(true);
  });

  it("reads an xsd:dateTime, with or without its time zone, where OCPP-J wants RFC 3339", () => {
    const at = (currentTime: string) => soap("Heartbeat", "response", { currentTime }, "station");
    expect(at("2026-01-01T00:00:00").ok).toBe(true);
    expect(json.validate("Heartbeat", "response", { currentTime: "2026-01-01T00:00:00" }).ok).toBe(
      false,
    );
    expect(at("2026-01-01t00:00:00z")).toEqual(invalid("type", "/currentTime"));
    expect(json.validate("Heartbeat", "response", { currentTime: "2026-01-01t00:00:00z" }).ok).toBe(
      true,
    );
    expect(at("2026-02-30T00:00:00Z")).toEqual(invalid("type", "/currentTime"));
  });

  it("reads an xsd:anyURI, a relative reference included, where OCPP-J wants an RFC 3986 URI", () => {
    for (const location of ["../firmware.bin", "firmware bin", "ftp://é.example/f"]) {
      const payload = { location, retrieveDate: "2026-01-01T00:00:00Z" };
      expect(soap("UpdateFirmware", "request", payload, "csms").ok).toBe(true);
      expect(json.validate("UpdateFirmware", "request", payload).ok).toBe(false);
    }
  });
});

describe("validateSoapPayload", () => {
  it("checks the sequence of each complex type", () => {
    expect(soap("Heartbeat", "request", {}, "station")).toEqual({ ok: true, value: undefined });
    expect(soap("Heartbeat", "request", { extra: 1 }, "station")).toEqual(
      invalid("element", "/extra"),
    );
    expect(soap("Heartbeat", "request", [], "station")).toEqual(invalid("type", ""));
    expect(soap("Heartbeat", "request", null, "station")).toEqual(invalid("type", ""));
    expect(soap("Authorize", "response", { idTagInfo: "Accepted" }, "station")).toEqual(
      invalid("type", "/idTagInfo"),
    );
    // A pointer escapes its tokens (RFC 6901 §3).
    expect(soap("Heartbeat", "request", { "a/~b": 1 }, "station")).toEqual(
      invalid("element", "/a~1~0b"),
    );
  });

  it("checks occurrences: required, single, list", () => {
    expect(soap("Authorize", "request", {}, "station")).toEqual(invalid("minOccurs", "/idTag"));
    expect(soap("Authorize", "request", { idTag: undefined }, "station")).toEqual(
      invalid("minOccurs", "/idTag"),
    );
    expect(soap("Authorize", "request", { idTag: ["A"] }, "station")).toEqual(
      invalid("maxOccurs", "/idTag"),
    );
    expect(soap("MeterValues", "request", meterValues({ meterValue }), "station")).toEqual(
      invalid("type", "/meterValue"),
    );
    // An empty optional list is the list absent, as decodeSoap reads it.
    expect(soap("MeterValues", "request", meterValues({ meterValue: [] }), "station").ok).toBe(
      true,
    );
    // A hole of a sparse list is a missing item.
    const holey = [meterValue, meterValue];
    delete holey[1];
    expect(soap("MeterValues", "request", meterValues({ meterValue: holey }), "station")).toEqual(
      invalid("type", "/meterValue/1"),
    );
  });

  it("checks the primitives", () => {
    const start = {
      connectorId: 1,
      idTag: "A",
      timestamp: "2026-01-01T00:00:00Z",
      meterStart: 0,
    };
    const request = (extra: Record<string, unknown>) =>
      soap("StartTransaction", "request", { ...start, ...extra }, "station");
    expect(request({}).ok).toBe(true);
    expect(request({ connectorId: 1.5 })).toEqual(invalid("type", "/connectorId"));
    expect(request({ connectorId: "1" })).toEqual(invalid("type", "/connectorId"));
    expect(request({ idTag: 1 })).toEqual(invalid("type", "/idTag"));
    expect(request({ timestamp: 0 })).toEqual(invalid("type", "/timestamp"));
    const data = { vendorId: "V" };
    expect(soap("DataTransfer", "request", data, "station").ok).toBe(true);
    const period = (limit: unknown) => ({
      status: "Accepted",
      chargingSchedule: {
        chargingRateUnit: "W",
        chargingSchedulePeriod: [{ startPeriod: 0, limit }],
      },
    });
    expect(soap("GetCompositeSchedule", "response", period(Number.NaN), "csms")).toEqual(
      invalid("type", "/chargingSchedule/chargingSchedulePeriod/0/limit"),
    );
    expect(soap("GetCompositeSchedule", "response", period("1"), "csms")).toEqual(
      invalid("type", "/chargingSchedule/chargingSchedulePeriod/0/limit"),
    );
    const reset = (value: unknown) =>
      soap("ChangeAvailability", "request", { connectorId: 0, type: value }, "csms");
    expect(reset("Operative").ok).toBe(true);
    expect(soap("GetLocalListVersion", "response", { listVersion: 1 }, "csms").ok).toBe(true);
  });

  it("checks booleans", () => {
    const profile = (value: unknown) =>
      soap(
        "GetConfiguration",
        "response",
        { configurationKey: [{ key: "K", readonly: value }] },
        "csms",
      );
    expect(profile(true).ok).toBe(true);
    expect(profile("true")).toEqual(invalid("type", "/configurationKey/0/readonly"));
  });

  it("checks maxLength in characters, not UTF-16 units", () => {
    const tag = (idTag: string) => soap("Authorize", "request", { idTag }, "station");
    expect(tag("a".repeat(20)).ok).toBe(true);
    expect(tag("a".repeat(21))).toEqual(invalid("maxLength", "/idTag"));
    // 20 characters outside the BMP: 40 UTF-16 code units.
    expect(tag("😀".repeat(20)).ok).toBe(true);
    expect(tag("😀".repeat(21))).toEqual(invalid("maxLength", "/idTag"));
  });

  it("checks fractionDigits on the decimal the encoder writes", () => {
    const period = (limit: number) => ({
      status: "Accepted",
      chargingSchedule: {
        chargingRateUnit: "W",
        chargingSchedulePeriod: [{ startPeriod: 0, limit }],
      },
    });
    const at = "/chargingSchedule/chargingSchedulePeriod/0/limit";
    for (const limit of [0, 1, -1, 0.1, 12.5, 1e21]) {
      expect(soap("GetCompositeSchedule", "response", period(limit), "csms").ok).toBe(true);
    }
    for (const limit of [0.25, 0.1 + 0.2, 1e-7]) {
      expect(soap("GetCompositeSchedule", "response", period(limit), "csms")).toEqual(
        invalid("fractionDigits", at),
      );
    }
  });

  it("checks an xsd:anyURI: collapsed, then an RFC 2396 reference once escaped", () => {
    const at = (location: string) => soap("GetDiagnostics", "request", { location }, "csms");
    // XSD 1.0 Part 2 §3.2.17 escapes what XLink 1.0 §5.4 lists, then reads RFC 2396 with RFC 2732.
    for (const location of [
      "",
      "#fragment",
      "?query",
      "relative/path;param?q#f",
      "urn:oasis:names",
      "mailto:a@b.example",
      "https://u:p@host.example:8443/a/b?c=d#e",
      "http://[2001:db8::1]:80/",
      "http://[::ffff:192.0.2.1]/",
      "http://[1:2:3:4:5:6:7:8]/",
      "file:///tmp/x",
      "with spaces/and é",
      "a?[b]#[c]",
      "%41%7e",
      "http://a:b@[::1]:8080/",
      "http://[::1]:/",
      "http://[::1]?q",
      "http://[::1]#f",
      "a:b?[c]",
    ]) {
      expect(at(location), location).toEqual({ ok: true, value: undefined });
    }
    for (const location of [
      " leading",
      "trailing ",
      "two  spaces",
      "a\tb",
      "%",
      "%4",
      "%zz",
      "a#b#c",
      "1a:b",
      "a b:c",
      "a:",
      "/a[b]",
      "http://a[b]/",
      "http://[::1/",
      "http://[1:2:3:4:5:6:7:8:9]/",
      "http://[1::2::3]/",
      "http://[::256.0.0.1]/",
      "http://[1.2.3.4::]/",
      "http://[::1]x/",
      "http://[::1]:8a/",
      "http://x[::1]/",
      "http://a@b@[::1]/",
      "http://[v1.x]/",
    ]) {
      expect(at(location), location).toEqual(invalid("type", "/location"));
    }
  });

  it("differs from Xerces 2.12 where RFC 2396 says otherwise, and nowhere else known", () => {
    // `node scripts/measure-anyuri.mjs` (by hand, with a JDK) asks the JDK's Xerces about
    // 13,881 references: its 23 differences are these two families, and no other.
    const at = (location: string) => soap("GetDiagnostics", "request", { location }, "csms").ok;
    // server = [ [ userinfo "@" ] hostport ] (RFC 2396 §3.2.2) may be empty; Xerces refuses it.
    expect(at("//")).toBe(true);
    // uric_no_slash (§3) has no bracket, RFC 2732 adds none; Xerces accepts one.
    expect(at("a:[b]")).toBe(false);
    expect(at("http:]")).toBe(false);
  });

  it("finds the operation in the service of the requester's peer", () => {
    // Reset is the station's service: a CSMS requests it.
    expect(soap("Reset", "request", { type: "Hard" }, "csms").ok).toBe(true);
    expect(soap("Reset", "request", { type: "Hard" }, "station")).toEqual({
      ok: false,
      error: { reason: "unknown-action" },
    });
    // A Security Whitepaper action has no SOAP binding; an inherited name is no action.
    for (const action of ["SignCertificate", "toString", "__proto__"]) {
      expect(soap(action, "request", {}, "station")).toEqual({
        ok: false,
        error: { reason: "unknown-action" },
      });
    }
  });

  it("throws on a programmer's error only", () => {
    const call = (target: unknown) =>
      validateSoapPayload(dialect, target as Parameters<typeof validateSoapPayload>[1], {});
    expect(() => call({ requester: "cs", action: "Heartbeat", kind: "request" })).toThrow(
      TypeError,
    );
    expect(() => call({ requester: "station", action: "Heartbeat", kind: "send" })).toThrow(
      TypeError,
    );
    expect(() => call({ requester: "station", action: 1, kind: "request" })).toThrow(TypeError);
    // What a payload built in code throws is not a verdict.
    const hostile = Object.defineProperty({}, "idTag", {
      enumerable: true,
      get: () => {
        throw new RangeError("getter");
      },
    });
    expect(() => soap("Authorize", "request", hostile, "station")).toThrow(RangeError);
  });
});

// Every field of a simple type with a facet, in every type of both services.
const restricted = (["csms", "station"] as const).flatMap((owner) =>
  Object.entries(dialect.services[owner].types).flatMap(([type, fields]) =>
    fields
      .filter((field) => field.maxLength ?? field.enumeration ?? field.fractionDigits)
      .map((field) => ({ owner, type, field })),
  ),
);

/** The value of a primitive field that keeps its facets. */
function goodValue(field: SoapField): unknown {
  if (field.enumeration) return field.enumeration[0];
  if (field.type === "string") return "a".repeat(field.maxLength ?? 1);
  if (field.type === "decimal") return 0.5;
  if (field.type === "integer") return 1;
  if (field.type === "boolean") return true;
  if (field.type === "anyURI") return "https://example.com/firmware.bin";
  return "2026-01-01T00:00:00Z";
}

/** The smallest payload of `type`, with `field` of `inner` set to `value` on the way. */
function minimal(
  service: SoapService,
  type: string,
  override?: { type: string; name: string; value: unknown },
) {
  const payload: Record<string, unknown> = {};
  for (const field of service.types[type]!) {
    const owned = override?.type === type && override.name === field.name;
    const leads =
      override !== undefined &&
      Object.hasOwn(service.types, field.type) &&
      pathTo(service, field.type, override.type, override.name) !== undefined;
    if (field.optional && !owned && !leads) continue;
    const one = owned
      ? override.value
      : Object.hasOwn(service.types, field.type)
        ? minimal(service, field.type, override)
        : goodValue(field);
    payload[field.name] = field.list ? [one] : one;
  }
  return payload;
}

/** Where `type` is reached from the body of an operation, as a JSON Pointer. */
function pathTo(
  service: SoapService,
  from: string,
  type: string,
  name: string,
): string | undefined {
  for (const field of service.types[from]!) {
    const at = `/${field.name}${field.list ? "/0" : ""}`;
    if (from === type && field.name === name) return at;
    if (Object.hasOwn(service.types, field.type)) {
      const inner = pathTo(service, field.type, type, name);
      if (inner !== undefined) return at + inner;
    }
  }
  return undefined;
}

describe("every facet of the 1.6 WSDLs", () => {
  it("has some to check", () => {
    expect(restricted.length).toBeGreaterThan(50);
    expect(restricted.some(({ field }) => field.fractionDigits === 1)).toBe(true);
  });

  it.each(restricted)("is checked on $owner $type/$field.name", ({ owner, type, field }) => {
    const service = dialect.services[owner];
    const bad =
      field.enumeration !== undefined
        ? "NotInTheEnumeration"
        : field.maxLength !== undefined
          ? "a".repeat(field.maxLength + 1)
          : 0.05;
    const constraint =
      field.enumeration !== undefined
        ? "enumeration"
        : field.maxLength !== undefined
          ? "maxLength"
          : "fractionDigits";
    let checked = 0;
    for (const [action, operation] of Object.entries(service.operations)) {
      for (const kind of ["request", "response"] as const) {
        const body = operation[kind].type;
        const path = pathTo(service, body, type, field.name);
        if (path === undefined) continue;
        const requester = peerOf(owner);
        const override = (value: unknown) => ({ type, name: field.name, value });
        expect(
          soap(action, kind, minimal(service, body, override(goodValue(field))), requester),
        ).toEqual({
          ok: true,
          value: undefined,
        });
        expect(soap(action, kind, minimal(service, body, override(bad)), requester)).toEqual(
          invalid(constraint, path),
        );
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

// Generated payloads that keep every facet: the validation agrees with the codec.
const primitives = (field: SoapField): fc.Arbitrary<unknown> => {
  if (field.enumeration) return fc.constantFrom(...field.enumeration);
  if (field.type === "string") {
    return fc.string({ unit: "grapheme-ascii", maxLength: field.maxLength ?? 30 });
  }
  if (field.type === "integer") return fc.integer({ min: -(2 ** 31), max: 2 ** 31 - 1 });
  if (field.type === "decimal") {
    return field.fractionDigits === undefined
      ? fc.double({ noNaN: true, noDefaultInfinity: true })
      : fc.integer({ min: -1e6, max: 1e6 }).map((tenths) => tenths / 10);
  }
  if (field.type === "boolean") return fc.boolean();
  if (field.type === "anyURI") {
    return fc.oneof(
      fc.webUrl({ withQueryParameters: true, withFragments: true }),
      fc.constantFrom("a/b", "é"),
    );
  }
  return fc.constantFrom(
    "2026-01-01T00:00:00Z",
    "2026-06-30T23:59:59.5+02:00",
    "2026-01-01T00:00:00",
  );
};

function payloadOf(
  service: SoapService,
  type: string,
  depth = 0,
): fc.Arbitrary<Record<string, unknown>> {
  const fields = service.types[type]!;
  const member = (field: SoapField): fc.Arbitrary<unknown> => {
    const one = Object.hasOwn(service.types, field.type)
      ? fc.constant(null).chain(() => payloadOf(service, field.type, depth + 1))
      : primitives(field);
    return field.list
      ? fc.array(one, { minLength: field.optional ? 0 : 1, maxLength: depth > 2 ? 1 : 3 })
      : one;
  };
  return fc.record(Object.fromEntries(fields.map((field) => [field.name, member(field)])), {
    requiredKeys: fields.filter((field) => !field.optional).map((field) => field.name),
  });
}

const operations = (["csms", "station"] as const).flatMap((owner) =>
  Object.entries(dialect.services[owner].operations).map(([action]) => ({ owner, action })),
);

describe("a payload that keeps the WSDL's facets", () => {
  it(
    "is valid, before the codec and as decodeSoap reads it back",
    async () => {
      const cases = fc.constantFrom(...operations).chain(({ owner, action }) => {
        const service = dialect.services[owner];
        const shape = service.operations[action]!;
        return fc.record({
          owner: fc.constant(owner),
          action: fc.constant(action),
          kind: fc.constantFrom("request" as const, "response" as const),
          request: payloadOf(service, shape.request.type),
          response: payloadOf(service, shape.response.type),
        });
      });
      await assertProperty(
        fc.property(cases, ({ owner, action, kind, request, response }) => {
          const requester = peerOf(owner);
          const payload = kind === "request" ? request : response;
          expect(soap(action, kind, payload, requester).ok).toBe(true);
          const written =
            kind === "request"
              ? encodeSoapRequest(dialect, {
                  sender: requester,
                  action: action as never,
                  chargeBoxIdentity: "CP1",
                  payload: payload as never,
                  addressing: { messageId: "urn:uuid:1", to: "http://csms.example/" },
                })
              : encodeSoapResponse(dialect, {
                  requester,
                  action: action as never,
                  payload: payload as never,
                  addressing: { relatesTo: "urn:uuid:1" },
                });
          expect(written.ok).toBe(true);
          if (!written.ok) return;
          const read = decodeSoap(dialect, written.value, {
            role: kind === "request" ? owner : requester,
          });
          expect(read.ok).toBe(true);
          if (!read.ok || read.value.kind === "fault") return;
          expect(soap(action, kind, read.value.payload, requester).ok).toBe(true);
        }),
        200,
      );
    },
    PROPERTY_TEST_TIMEOUT,
  );
});

describe("decodeSoap, for what a number cannot carry", () => {
  const schedule = (limit: string) => {
    const written = encodeSoapResponse(dialect, {
      requester: "csms",
      action: "GetCompositeSchedule",
      payload: {
        status: "Accepted",
        chargingSchedule: {
          chargingRateUnit: "W",
          chargingSchedulePeriod: [{ startPeriod: 0, limit: 7 }],
        },
      },
      addressing: { relatesTo: "urn:uuid:1" },
    });
    if (!written.ok) throw new Error("not written");
    return decodeSoap(
      dialect,
      written.value.replace("<o:limit>7</o:limit>", `<o:limit>${limit}</o:limit>`),
      {
        role: "csms",
      },
    );
  };
  const path = "/chargingSchedule/chargingSchedulePeriod/0/limit";

  it("decides fractionDigits on the text, before a double rounds it", () => {
    // 0.30000000000000000001 reads as the double 0.3: one digit, where the text has 20.
    expect(Number("0.30000000000000000001")).toBe(0.3);
    for (const limit of ["0.30000000000000000001", "0.25", "1.0000000000000000001", " 0.05 "]) {
      expect(schedule(limit), limit).toEqual({
        ok: false,
        error: { reason: "invalid-body", faultCode: "Sender", path },
      });
    }
  });

  it("counts the digits of a long decimal in linear time", () => {
    // 200,000 zeros, a body within the default 256 KiB: /0+$/ took about 15 s here.
    const zeros = "0".repeat(200_000);
    const started = performance.now();
    expect(schedule(`1.${zeros}1`)).toEqual({
      ok: false,
      error: { reason: "invalid-body", faultCode: "Sender", path },
    });
    const read = schedule(`1.5${zeros}`);
    expect(read.ok && read.value.kind === "response" && read.value.payload).toEqual({
      status: "Accepted",
      chargingSchedule: {
        chargingRateUnit: "W",
        chargingSchedulePeriod: [{ startPeriod: 0, limit: 1.5 }],
      },
    });
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("counts the digits of the value: trailing zeros are none", () => {
    for (const [limit, value] of [
      ["1.50", 1.5],
      ["2.000000000000000000000", 2],
      [" 3. ", 3],
      [".5", 0.5],
      ["-0.0", 0],
    ] as const) {
      const read = schedule(limit);
      expect(read.ok && read.value.kind === "response" && read.value.payload, limit).toEqual({
        status: "Accepted",
        chargingSchedule: {
          chargingRateUnit: "W",
          chargingSchedulePeriod: [{ startPeriod: 0, limit: value }],
        },
      });
    }
  });
});

describe("an xsd:anyURI on the wire", () => {
  const diagnostics = (location: string) => {
    const written = encodeSoapRequest(dialect, {
      sender: "csms",
      action: "GetDiagnostics",
      chargeBoxIdentity: "CP1",
      payload: { location: "x" },
      addressing: { messageId: "urn:uuid:1", to: "http://station.example/" },
    });
    if (!written.ok) throw new Error("not written");
    return decodeSoap(
      dialect,
      written.value.replace("<o:location>x</o:location>", `<o:location>${location}</o:location>`),
      { role: "station" },
    );
  };

  it("is collapsed when read, as its whiteSpace facet says", () => {
    const read = diagnostics(" \n https://a.example/x  ");
    expect(read.ok && read.value.kind === "request" && read.value.payload).toEqual({
      location: "https://a.example/x",
    });
  });

  it("is refused outside its lexical space", () => {
    for (const location of ["%zz", "a#b#c", "1a:b"]) {
      expect(diagnostics(location)).toEqual({
        ok: false,
        error: { reason: "invalid-body", faultCode: "Sender", path: "/location" },
      });
    }
  });

  it("is written only collapsed and in its lexical space", () => {
    const write = (location: string) =>
      encodeSoapRequest(dialect, {
        sender: "csms",
        action: "GetDiagnostics",
        chargeBoxIdentity: "CP1",
        payload: { location },
        addressing: { messageId: "urn:uuid:1", to: "http://station.example/" },
      });
    for (const location of [" a", "a  b", "%zz"]) {
      expect(write(location)).toEqual({
        ok: false,
        error: { reason: "invalid-payload", path: "/location", constraint: "type" },
      });
    }
    expect(write("a b").ok).toBe(true);
  });
});
