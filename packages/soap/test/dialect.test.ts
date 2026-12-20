// The 1.6 dialect against the 1.6 JSON schemas: OCPP-J derives its payloads
// from the SOAP messages, so the two must name the same members. Where they
// differ, occurrences and facets included, is the inventory of docs/soap.md
// ("OCPP-S validation"), and this test pins it (#325).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { schemas as schemas12 } from "../../sdk/src/validation/v12.js";
import { schemas as schemas15 } from "../../sdk/src/validation/v15.js";
import { schemas } from "../../sdk/src/validation/v16.js";
import type { SoapDialect, SoapService } from "../src/index.js";
import { dialect as dialect12 } from "../src/v12.js";
import { dialect as dialect15 } from "../src/v15.js";
import { dialect } from "../src/v16.js";

type Schema = {
  $ref?: string;
  type?: string;
  format?: string;
  properties?: Record<string, Schema>;
  required?: readonly string[];
  items?: Schema;
  minItems?: number;
  maxLength?: number;
  enum?: readonly string[];
  multipleOf?: number;
  definitions?: Record<string, Schema>;
};
const json = {
  string: "string",
  anyURI: "string",
  integer: "integer",
  decimal: "number",
  boolean: "boolean",
  dateTime: "string",
} as const;

function differences(
  service: SoapService,
  type: string,
  schema: Schema,
  root: Schema,
  path: string,
) {
  const resolve = (node: Schema) =>
    node.$ref ? root.definitions![node.$ref.split("/").pop()!]! : node;
  const found: string[] = [];
  const node = resolve(schema);
  const fields = service.types[type]!;
  const required = new Set(node.required ?? []);
  for (const field of fields) {
    const at = `${path}/${field.name}`;
    const property = node.properties?.[field.name];
    if (property === undefined) {
      found.push(`${at}: SOAP only`);
      continue;
    }
    if ((field.optional === true) === required.has(field.name)) found.push(`${at}: occurrence`);
    const resolved = resolve(property);
    if ((field.list === true) !== (resolved.type === "array")) found.push(`${at}: list`);
    // A required list has one item at least in XSD; JSON says so with minItems.
    if (field.list && !field.optional && resolved.minItems !== 1) found.push(`${at}: minItems`);
    const item = resolve(resolved.type === "array" ? resolved.items! : resolved);
    if (Object.hasOwn(service.types, field.type)) {
      if (item.type === "object") found.push(...differences(service, field.type, item, root, at));
      else found.push(`${at}: complex`);
      continue;
    }
    if (json[field.type as keyof typeof json] !== item.type) found.push(`${at}: type`);
    const format = field.type === "dateTime" ? "date-time" : undefined;
    if (item.format !== format) found.push(`${at}: format ${item.format}`);
    if (field.maxLength !== item.maxLength) found.push(`${at}: maxLength`);
    const soapOnly = (field.enumeration ?? []).filter((value) => !item.enum?.includes(value));
    const jsonOnly = (item.enum ?? []).filter((value) => !field.enumeration?.includes(value));
    for (const value of soapOnly) found.push(`${at}: enumeration ${value} SOAP only`);
    for (const value of jsonOnly) found.push(`${at}: enumeration ${value} JSON only`);
    // fractionDigits 1 is what the JSON schemas write as multipleOf 0.1.
    const digits = item.multipleOf === 0.1 ? 1 : item.multipleOf;
    if (field.fractionDigits !== digits) found.push(`${at}: fractionDigits`);
  }
  for (const name of Object.keys(node.properties ?? {})) {
    if (!fields.some((field) => field.name === name)) found.push(`${path}/${name}: JSON only`);
  }
  return found;
}

describe("the OCPP 1.6 SOAP dialect", () => {
  it("has the operations of the pinned WSDLs: 10 for the CSMS, 19 for a station", () => {
    expect(Object.keys(dialect.services.csms.operations)).toHaveLength(10);
    expect(Object.keys(dialect.services.station.operations)).toHaveLength(19);
    expect(dialect.services.csms.namespace).toBe("urn://Ocpp/Cs/2015/10/");
    expect(dialect.services.station.namespace).toBe("urn://Ocpp/Cp/2015/10/");
    expect(dialect.services.csms.operations.Heartbeat).toEqual({
      request: { element: "heartbeatRequest", type: "HeartbeatRequest", action: "/Heartbeat" },
      response: {
        element: "heartbeatResponse",
        type: "HeartbeatResponse",
        action: "/HeartbeatResponse",
      },
    });
  });

  it("names every member of the 1.6 JSON schemas, and differs from them where docs/soap.md says", () => {
    const found: string[] = [];
    for (const role of ["csms", "station"] as const) {
      const service = dialect.services[role];
      for (const [action, operation] of Object.entries(service.operations)) {
        for (const kind of ["request", "response"] as const) {
          const schema = (schemas[kind] as Record<string, Schema>)[action]!;
          found.push(
            ...differences(service, operation[kind].type, schema, schema, `${action}.${kind}`),
          );
        }
      }
    }
    expect(found).toEqual([
      // The WSDL lets a MeterValues.req carry no meterValue; the JSON schema requires one.
      "MeterValues.request/meterValue: occurrence",
      // A required list of the WSDL has an item at least; the JSON schemas allow [].
      "MeterValues.request/meterValue/sampledValue: minItems",
      // The JSON schemas also allow the misspelling Celcius; the WSDL has Celsius only.
      "MeterValues.request/meterValue/sampledValue/unit: enumeration Celcius JSON only",
      "StopTransaction.request/transactionData/sampledValue: minItems",
      "StopTransaction.request/transactionData/sampledValue/unit: enumeration Celcius JSON only",
      // An xsd:anyURI, an RFC 2396 URI reference, relative ones included; JSON wants an RFC 3986 URI.
      "GetDiagnostics.request/location: format uri",
      "RemoteStartTransaction.request/chargingProfile/chargingSchedule/chargingSchedulePeriod: minItems",
      "GetCompositeSchedule.response/chargingSchedule/chargingSchedulePeriod: minItems",
      "SetChargingProfile.request/csChargingProfiles/chargingSchedule/chargingSchedulePeriod: minItems",
      "UpdateFirmware.request/location: format uri",
    ]);
  });

  it("has xsd:int integers, which JSON leaves unbounded", () => {
    const integers: string[] = [];
    for (const role of ["csms", "station"] as const) {
      for (const [type, fields] of Object.entries(dialect.services[role].types)) {
        for (const field of fields)
          if (field.type === "integer") integers.push(`${type}/${field.name}`);
      }
    }
    // The generator maps xsd:int, and no other integer type, to "integer".
    expect(integers.length).toBeGreaterThan(0);
    for (const [, schema] of Object.entries(schemas.request)) {
      expect(JSON.stringify(schema)).not.toMatch(/"(minimum|maximum)"/);
    }
    for (const [, schema] of Object.entries(schemas.response)) {
      expect(JSON.stringify(schema)).not.toMatch(/"(minimum|maximum)"/);
    }
  });

  it("is frozen", () => {
    expect(Object.isFrozen(dialect)).toBe(true);
    expect(Object.isFrozen(dialect.services.station.types.ChargingProfile)).toBe(true);
    expect(Object.isFrozen(dialect.services.station.types.ChargingProfile![0])).toBe(true);
  });

  it("is generated from the WSDLs whose digests the provenance manifest pins", () => {
    const manifest = JSON.parse(
      readFileSync(new URL("../../sdk/provenance/sources.json", import.meta.url), "utf8"),
    ) as { releases: { version: string; soapServices?: Record<string, { sha256: string }> }[] };
    const pinned = manifest.releases.find(({ version }) => version === "1.6")!.soapServices!;
    const module = readFileSync(new URL("../src/generated/v16.ts", import.meta.url), "utf8");
    expect(module).toContain(`sha256 ${pinned.csms!.sha256}`);
    expect(module).toContain(`sha256 ${pinned.station!.sha256}`);
  });
});

function inventory(of: SoapDialect, json: { request: object; response: object }) {
  const found: string[] = [];
  for (const role of ["csms", "station"] as const) {
    const service = of.services[role];
    for (const [action, operation] of Object.entries(service.operations)) {
      for (const kind of ["request", "response"] as const) {
        const schema = (json[kind] as Record<string, Schema>)[action]!;
        found.push(
          ...differences(service, operation[kind].type, schema, schema, `${action}.${kind}`),
        );
      }
    }
  }
  return found;
}

const pinnedIn = (version: string, file: string) => {
  const manifest = JSON.parse(
    readFileSync(new URL("../../sdk/provenance/sources.json", import.meta.url), "utf8"),
  ) as { releases: { version: string; soapServices?: Record<string, { sha256: string }> }[] };
  const pinned = manifest.releases.find((release) => release.version === version)!.soapServices!;
  const module = readFileSync(new URL(`../src/generated/${file}.ts`, import.meta.url), "utf8");
  return [pinned.csms!.sha256, pinned.station!.sha256].every((sha) =>
    module.includes(`sha256 ${sha}`),
  );
};

describe("the OCPP 1.2 SOAP dialect", () => {
  it("has the operations of the pinned WSDLs: 9 for the CSMS, 9 for a station", () => {
    expect(Object.keys(dialect12.services.csms.operations)).toHaveLength(9);
    expect(Object.keys(dialect12.services.station.operations)).toHaveLength(9);
    expect(dialect12.services.csms.namespace).toBe("urn://Ocpp/Cs/2010/08/");
    expect(dialect12.services.station.namespace).toBe("urn://Ocpp/Cp/2010/08/");
    expect(dialect12.services.csms.portType).toBe("CentralSystemService");
    expect(dialect12.services.station.portType).toBe("ChargePointService");
  });

  it("declares the request actions, and gives each response its WS-Addressing default action", () => {
    expect(dialect12.services.csms.operations.Heartbeat).toEqual({
      request: { element: "heartbeatRequest", type: "HeartbeatRequest", action: "/Heartbeat" },
      response: {
        element: "heartbeatResponse",
        type: "HeartbeatResponse",
        // The wsaw default for an output without wsaw:Action: CXF with the WSDL and Metro.
        action: "urn://Ocpp/Cs/2010/08/:CentralSystemService:HeartbeatResponse",
        // The JAX-WS default without the WSDL: SteVe 3.15.0 and CXF 4.2.5.
        alternateActions: ["urn://Ocpp/Cs/2010/08/CentralSystemService/HeartbeatResponse"],
      },
    });
    for (const role of ["csms", "station"] as const) {
      const { namespace, portType } = dialect12.services[role];
      for (const [action, operation] of Object.entries(dialect12.services[role].operations)) {
        expect(operation.request).not.toHaveProperty("alternateActions");
        expect(operation.request.action).toBe(`/${action}`);
        expect(operation.response.action).toBe(`${namespace}:${portType}:${action}Response`);
        expect(operation.response.alternateActions).toEqual([
          `${namespace}${portType}/${action}Response`,
        ]);
      }
    }
  });

  it("gives an alternate action to no message of 1.5 or 1.6, whose actions are declared", () => {
    for (const of of [dialect15, dialect]) {
      for (const role of ["csms", "station"] as const) {
        for (const operation of Object.values(of.services[role].operations)) {
          expect(operation.request).not.toHaveProperty("alternateActions");
          expect(operation.response).not.toHaveProperty("alternateActions");
        }
      }
    }
  });

  it("names every member of the derived 1.2 JSON schemas but the connectorId of the specification", () => {
    expect(inventory(dialect12, schemas12)).toEqual([
      // An xsd:anyURI, an RFC 2396 URI reference; the derivation writes format uri, as 1.6 does.
      "GetDiagnostics.request/location: format uri",
      "UpdateFirmware.request/location: format uri",
      // The derived schema adds it from 1.2 §6.22; the WSDL has none (ADR 0008).
      "RemoteStartTransaction.request/connectorId: JSON only",
    ]);
  });

  it("is frozen and generated from the pinned WSDLs", () => {
    expect(Object.isFrozen(dialect12.services.csms.operations)).toBe(true);
    expect(pinnedIn("1.2", "v12")).toBe(true);
  });
});

describe("the OCPP 1.5 SOAP dialect", () => {
  it("has the operations of the pinned WSDLs: 10 for the CSMS, 15 for a station", () => {
    expect(Object.keys(dialect15.services.csms.operations)).toHaveLength(10);
    expect(Object.keys(dialect15.services.station.operations)).toHaveLength(15);
    expect(dialect15.services.csms.namespace).toBe("urn://Ocpp/Cs/2012/06/");
    expect(dialect15.services.station.namespace).toBe("urn://Ocpp/Cp/2012/06/");
    expect(dialect15.services.csms.operations.Heartbeat!.response.action).toBe(
      "/HeartbeatResponse",
    );
  });

  it("reads a meter value's value as character content with attributes", () => {
    const fields = dialect15.services.csms.types["MeterValue/value"]!;
    expect(fields.map((field) => [field.name, field.text ?? field.attribute])).toEqual([
      ["value", true],
      ["context", true],
      ["format", true],
      ["measurand", true],
      ["location", true],
      ["unit", true],
    ]);
    expect(fields[0]).toEqual({ name: "value", type: "string", text: true });
    expect(fields.slice(1).every((field) => field.attribute && field.optional)).toBe(true);
    expect(dialect15.services.csms.types.MeterValue).toContainEqual({
      name: "value",
      type: "MeterValue/value",
      list: true,
    });
  });

  it("names every member of the derived 1.5 JSON schemas, and differs where 1.6 does", () => {
    expect(inventory(dialect15, schemas15)).toEqual([
      // A required list of the WSDL has an item at least; the derivation emits no minItems.
      "StopTransaction.request/transactionData/values/value: minItems",
      "MeterValues.request/values/value: minItems",
      "GetDiagnostics.request/location: format uri",
      "UpdateFirmware.request/location: format uri",
    ]);
  });

  it("is frozen and generated from the pinned WSDLs", () => {
    expect(Object.isFrozen(dialect15.services.csms.types["MeterValue/value"])).toBe(true);
    expect(pinnedIn("1.5", "v15")).toBe(true);
  });
});
