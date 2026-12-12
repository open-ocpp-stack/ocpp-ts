// The 1.6 dialect against the 1.6 JSON schemas: OCPP-J derives its payloads
// from the SOAP messages, so the two must name the same members.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { schemas } from "../../sdk/src/validation/v16.js";
import type { SoapService } from "../src/index.js";
import { dialect } from "../src/v16.js";

type Schema = {
  $ref?: string;
  type?: string;
  format?: string;
  properties?: Record<string, Schema>;
  required?: readonly string[];
  items?: Schema;
  definitions?: Record<string, Schema>;
};
const json = {
  string: "string",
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
    const item = resolve(resolved.type === "array" ? resolved.items! : resolved);
    if (Object.hasOwn(service.types, field.type)) {
      if (item.type === "object") found.push(...differences(service, field.type, item, root, at));
      else found.push(`${at}: complex`);
    } else if (json[field.type as keyof typeof json] !== item.type) found.push(`${at}: type`);
    else if (field.type === "dateTime" && item.format !== "date-time") found.push(`${at}: format`);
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

  it("names every member of the 1.6 JSON schemas, with one difference in occurrence", () => {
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
    // The WSDL lets a MeterValues.req carry no meterValue; the JSON schema requires one.
    expect(found).toEqual(["MeterValues.request/meterValue: occurrence"]);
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
