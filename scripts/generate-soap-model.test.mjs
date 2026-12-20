import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { emitSoapModel, emitSoapTypes, targets } from "./generate-soap-model.mjs";

const object = (properties, required = []) => ({ type: "object", properties, required });
const operation = (type) => ({
  request: { element: "r", type: `${type}Request`, action: `/${type}` },
  response: { element: "s", type: `${type}Response`, action: `/${type}Response` },
});

/** The module of one CSMS operation `Op`, whose request is `fields` against `schema`. */
function emit(fields, schema, types = {}) {
  const service = {
    operations: { Op: operation("Op") },
    types: { OpRequest: fields, OpResponse: [], ...types },
  };
  const station = { operations: {}, types: {} };
  return emitSoapTypes({ csms: service, station }, (_, kind) =>
    kind === "request" ? schema : object({}),
  ).replace(/\s+/g, " ");
}

test("keeps the OCPP-J type of a message whose shape is the same", () => {
  const output = emit(
    [
      { name: "id", type: "integer" },
      { name: "note", type: "string", optional: true },
    ],
    object({ id: { type: "integer" }, note: { type: "string" } }, ["id"]),
  );
  assert.match(output, /readonly Op: json\.CallRequests\["Op"\];/);
  assert.doesNotMatch(output, /export type OpRequest/);
});

test("overrides an occurrence, a required list, and an enumeration", () => {
  const output = emit(
    [
      { name: "a", type: "integer", optional: true },
      { name: "b", type: "string", list: true },
      { name: "c", type: "string", enumeration: ["X", "Z"] },
    ],
    object(
      {
        a: { type: "integer" },
        b: { type: "array", items: { type: "string" } },
        c: { type: "string", enum: ["X", "Y"] },
      },
      ["a", "b", "c"],
    ),
  );
  assert.match(
    output,
    /export type OpRequest = Omit<json\.CallRequests\["Op"\], "a" \| "b" \| "c"> & \{ readonly a\?: NonNullable<json\.CallRequests\["Op"\]\["a"\]>; readonly b: NonEmpty<NonNullable<json\.CallRequests\["Op"\]\["b"\]>\[number\]>; readonly c: Exclude<NonNullable<json\.CallRequests\["Op"\]\["c"\]>, "Y"> \| "Z"; \};/,
  );
  assert.match(output, /readonly Op: OpRequest;/);
});

test("names a nested type after its path, over a local alias of the OCPP-J one", () => {
  const nested = (required) =>
    emit(
      [{ name: "items", type: "Item", list: true, optional: true }],
      {
        ...object({ items: { type: "array", items: { $ref: "#/definitions/Item" } } }),
        definitions: { Item: object({ v: { type: "string" } }, required) },
      },
      { Item: [{ name: "v", type: "string", optional: true }] },
    );
  const output = nested([]);
  assert.doesNotMatch(output, /Item/);
  const changed = nested(["v"]);
  assert.match(
    changed,
    /type JsonOpRequestItems = NonNullable<json\.CallRequests\["Op"\]\["items"\]>\[number\];/,
  );
  assert.match(
    changed,
    /export type OpRequestItems = Omit<JsonOpRequestItems, "v"> & \{ readonly v\?:/,
  );
  assert.match(changed, /readonly items\?: readonly \(OpRequestItems\)\[\];/);
});

test("omits a member of OCPP-J only that the target lists, and refuses any other", () => {
  const fields = [{ name: "id", type: "integer" }];
  const schema = (required) =>
    object({ id: { type: "integer" }, extra: { type: "integer" } }, ["id", ...required]);
  const target = (jsonOnly) => ({ version: "9.9", folder: "v99", jsonOnly });
  const station = { operations: {}, types: {} };
  const emitFor = (jsonOnly, required = []) =>
    emitSoapTypes(
      {
        csms: { operations: { Op: operation("Op") }, types: { OpRequest: fields, OpResponse: [] } },
        station,
      },
      (_, kind) => (kind === "request" ? schema(required) : object({})),
      target(jsonOnly),
    ).replace(/\s+/g, " ");
  assert.match(
    emitFor(["Op.request/extra"]),
    /export type OpRequest = Omit<json\.CallRequests\["Op"\], "extra">;/,
  );
  // Unlisted, listed under another path, required, or listed and absent: refused.
  assert.throws(() => emitFor([]), /Op\.request\/extra: a member of OCPP-J only/);
  assert.throws(
    () => emitFor(["Op.response/extra"]),
    /Op\.request\/extra: a member of OCPP-J only/,
  );
  assert.throws(
    () => emitFor(["Op.request/extra"], ["extra"]),
    /Op\.request\/extra: a required member of OCPP-J only/,
  );
  assert.throws(
    () => emitFor(["Op.request/extra", "Op.request/other"]),
    /Op\.request\/other: listed as a member of OCPP-J only, and is none/,
  );
});

test("refuses every difference no type rule covers", () => {
  const refusals = [
    [
      [],
      object({ x: { type: "string" } }, ["x"]),
      /Op\.request\/x: a member of OCPP-J only, which no type rule covers/,
    ],
    [[{ name: "x", type: "string" }], object({}), /Op\.request\/x: a member of OCPP-S only/],
    [
      [{ name: "x", type: "string", list: true }],
      object({ x: { type: "string" } }, ["x"]),
      /Op\.request\/x: a list on one binding only/,
    ],
    [
      [{ name: "x", type: "integer" }],
      object({ x: { type: "string" } }, ["x"]),
      /Op\.request\/x: another JSON type/,
    ],
    [
      [{ name: "x", type: "string" }],
      object({ x: { type: "string", enum: ["A"] } }, ["x"]),
      /Op\.request\/x: an enumeration of OCPP-J only/,
    ],
    [
      [{ name: "x", type: "Nested" }],
      object({ x: { type: "string" } }, ["x"]),
      /Op\.request\/x: complex in OCPP-S only/,
    ],
    [
      [{ name: "x", type: "string" }],
      object({ x: { $ref: "#/definitions/Missing" } }, ["x"]),
      /Op\.request: unresolved #\/definitions\/Missing/,
    ],
  ];
  for (const [fields, schema, message] of refusals) {
    assert.throws(() => emit(fields, schema, { Nested: [] }), message);
  }
});

test("refuses two services that type one action apart", () => {
  const service = (optional) => ({
    operations: { Op: operation("Op") },
    types: { OpRequest: [{ name: "x", type: "string", optional }], OpResponse: [] },
  });
  const schemaOf = (_, kind) =>
    kind === "request" ? object({ x: { type: "string" } }, ["x"]) : object({});
  assert.doesNotThrow(() =>
    emitSoapTypes({ csms: service(false), station: service(false) }, schemaOf),
  );
  assert.throws(
    () => emitSoapTypes({ csms: service(true), station: service(true) }, schemaOf),
    /Op\.request: a SOAP type in both services/,
  );
  assert.throws(
    () => emitSoapTypes({ csms: service(false), station: service(true) }, schemaOf),
    /Op\.request: the two services disagree/,
  );
});

test("generates the 1.6 differences that docs/soap.md lists, and only them", async () => {
  const output = await emitSoapModel();
  const named = [...output.matchAll(/^export type (\w+) =/gm)].map(([, name]) => name);
  assert.deepEqual(named, [
    "GetCompositeScheduleResponseChargingSchedule",
    "GetCompositeScheduleResponse",
    "MeterValuesRequestMeterValueSampledValue",
    "MeterValuesRequestMeterValue",
    "MeterValuesRequest",
    "RemoteStartTransactionRequestChargingProfileChargingSchedule",
    "RemoteStartTransactionRequestChargingProfile",
    "RemoteStartTransactionRequest",
    "SetChargingProfileRequestCsChargingProfilesChargingSchedule",
    "SetChargingProfileRequestCsChargingProfiles",
    "SetChargingProfileRequest",
    "StopTransactionRequestTransactionDataSampledValue",
    "StopTransactionRequestTransactionData",
    "StopTransactionRequest",
  ]);
  assert.doesNotMatch(output, /from "@open-ocpp-stack\/ocpp-ts-soap|fast-xml-parser/);
});

test("generates the 1.2 and 1.5 differences, and only them", async () => {
  const named = async (version) => {
    const target = targets.find((candidate) => candidate.version === version);
    const output = await emitSoapModel(target);
    assert.match(output, new RegExp(`import type \\* as json from "\\./${target.folder}\\.js";`));
    return [...output.matchAll(/^export type (\w+) =/gm)].map(([, name]) => name);
  };
  // 1.2: the connectorId the derivation adds from the specification.
  assert.deepEqual(await named("1.2"), ["RemoteStartTransactionRequest"]);
  // 1.5: a meter value has a value at least, as in the WSDL.
  assert.deepEqual(await named("1.5"), [
    "MeterValuesRequestValues",
    "MeterValuesRequest",
    "StopTransactionRequestTransactionDataValues",
    "StopTransactionRequestTransactionData",
    "StopTransactionRequest",
  ]);
});
