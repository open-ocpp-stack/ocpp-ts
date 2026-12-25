import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vite-plus/test";
import { emitPayloadTypes } from "./emit-payload-types.mjs";

const schemas = fileURLToPath(new URL("../packages/sdk/schemas/v16/", import.meta.url));

function root(properties, extra = {}) {
  return { type: "object", additionalProperties: false, properties, ...extra };
}

function emit(...entries) {
  return emitPayloadTypes(
    entries.map(([typeName, schema], index) => ({ typeName, schema, source: `file${index}.json` })),
  ).replace(/\s+/g, " ");
}

const statusEnum = {
  type: "string",
  additionalProperties: false,
  enum: ["Accepted", "Current.Import"],
};

test("emits a string enum as a string-literal union", () => {
  const output = emit([
    "Reset",
    root(
      { status: { $ref: "#/definitions/StatusEnumType" } },
      {
        required: ["status"],
        definitions: { StatusEnumType: statusEnum },
      },
    ),
  ]);
  assert.match(output, /export type StatusEnumType = "Accepted" \| "Current\.Import";/);
  assert.match(output, /export type Reset = \{ readonly status: StatusEnumType; \};/);
});

test("rejects a non-string enum", () => {
  assert.throws(
    () => emit(["Bad", root({ level: { type: "integer", enum: [1, 2] } })]),
    /file0\.json#\/properties\/level/,
  );
});

test("closes objects without additional properties and opens the others", () => {
  const output = emit([
    "Open",
    {
      type: "object",
      properties: { vendorId: { type: "string", maxLength: 255 } },
      required: ["vendorId"],
    },
  ]);
  assert.match(
    output,
    /export type Open = \{ readonly vendorId: string; readonly \[key: string\]: unknown; \};/,
  );
});

test("forbids every property on an empty closed object", () => {
  const output = emit(["Heartbeat", root({})]);
  assert.match(output, /export type Heartbeat = \{ readonly \[key: string\]: never; \};/);
});

test("marks properties outside required as optional", () => {
  const output = emit([
    "Boot",
    root(
      { vendor: { type: "string" }, model: { type: "string", format: "uri" } },
      { required: ["vendor"] },
    ),
  ]);
  assert.match(output, /readonly vendor: string;/);
  assert.match(output, /readonly model\?: string;/);
  assert.doesNotMatch(output, /undefined/);
});

test("maps a list of minItems 1 to a non-empty tuple", () => {
  const output = emit([
    "Tags",
    root({ tags: { type: "array", minItems: 1, items: { type: "string", enum: ["a", "b"] } } }),
  ]);
  assert.match(output, /readonly tags\?: NonEmpty<"a" \| "b">;/);
  assert.match(output, /type NonEmpty<T> = readonly \[T, \.\.\.T\[\]\];/);
  assert.throws(
    () => emit(["Tags", root({ tags: { type: "array", minItems: 2, items: { type: "string" } } })]),
    /Unsupported minItems 2 at .*#\/properties\/tags/,
  );
  assert.throws(
    () => emit(["NonEmpty", root({ tags: { type: "array", items: { type: "string" } } })]),
    /NonEmpty is a schema type/,
  );
});

test("maps nested arrays of inline objects and enums to readonly arrays", () => {
  const output = emit([
    "Meter",
    root({
      values: {
        type: "array",
        maxItems: 4,
        items: root(
          {
            phase: { type: "string", enum: ["L1", "L2"] },
            flags: { type: "array", items: { type: "boolean" } },
          },
          { required: ["phase"] },
        ),
      },
    }),
  ]);
  assert.match(
    output,
    /readonly values\?: readonly \{ readonly phase: "L1" \| "L2"; readonly flags\?: readonly boolean\[\]; \}\[\];/,
  );
  assert.doesNotMatch(output, /NonEmpty/);
  const enums = emit([
    "Tags",
    root({ tags: { type: "array", items: { type: "string", enum: ["a", "b"] } } }),
  ]);
  assert.match(enums, /readonly tags\?: readonly \("a" \| "b"\)\[\];/);
});

test("maps integer and number to number", () => {
  const output = emit([
    "Limits",
    root(
      {
        limit: { type: "number", multipleOf: 0.1 },
        count: { type: "integer", minimum: 0, maximum: 9 },
      },
      { required: ["count", "limit"] },
    ),
  ]);
  assert.match(output, /readonly limit: number; readonly count: number;/);
});

test("quotes property names that are not identifiers", () => {
  const output = emit(["Odd", root({ "x-vendor": { type: "string" } })]);
  assert.match(output, /readonly "x-vendor"\?: string;/);
});

test("emits identical definitions once", () => {
  const custom = (description) => ({
    description,
    javaType: "CustomData",
    type: "object",
    properties: { vendorId: { type: "string", maxLength: 255 } },
    required: ["vendorId"],
  });
  const output = emit(
    [
      "A",
      root(
        { customData: { $ref: "#/definitions/CustomDataType" } },
        { definitions: { CustomDataType: custom("one") } },
      ),
    ],
    [
      "B",
      root(
        { customData: { $ref: "#/definitions/CustomDataType" } },
        { definitions: { CustomDataType: custom("two") } },
      ),
    ],
  );
  assert.equal(output.match(/export type CustomDataType =/g)?.length, 1);
});

// The OCPP 1.6 Security Whitepaper declares CertificateHashDataType in two
// schemas; only GetInstalledCertificateIds.conf names a javaType.
async function whitepaperCertificateHashes() {
  const read = async (stem) => ({
    typeName: stem,
    schema: JSON.parse(await readFile(join(schemas, `${stem}.json`), "utf8")),
    source: `${stem}.json`,
  });
  return Promise.all([read("DeleteCertificate"), read("GetInstalledCertificateIdsResponse")]);
}

test("emits the whitepaper CertificateHashDataType once, ignoring its javaType", async () => {
  const entries = await whitepaperCertificateHashes();
  const [left, right] = entries.map(({ schema }) => schema.definitions.CertificateHashDataType);
  assert.notDeepEqual(left, right);
  const { javaType, ...withoutJavaType } = right;
  assert.equal(javaType, "CertificateHashData");
  assert.deepEqual(withoutJavaType, left);
  const output = emitPayloadTypes(entries);
  assert.equal(output.match(/export type CertificateHashDataType = \{/g)?.length, 1);
});

test("rejects whitepaper CertificateHashDataType definitions that differ in structure", async () => {
  const entries = await whitepaperCertificateHashes();
  entries[1].schema.definitions.CertificateHashDataType.properties.serialNumber.maxLength = 41;
  assert.throws(
    () => emitPayloadTypes(entries),
    /CertificateHashDataType.*DeleteCertificate\.json.*GetInstalledCertificateIdsResponse\.json/,
  );
});

test("rejects same-name definitions that differ", () => {
  const status = (maxLength) => ({
    type: "object",
    properties: { info: { type: "string", maxLength } },
  });
  assert.throws(
    () =>
      emit(
        ["A", root({}, { definitions: { StatusInfoType: status(512) } })],
        ["B", root({}, { definitions: { StatusInfoType: status(1024) } })],
      ),
    /StatusInfoType.*file0\.json.*file1\.json/,
  );
});

test("rejects a definition named like a root type", () => {
  assert.throws(
    () => emit(["A", root({})], ["B", root({}, { definitions: { A: statusEnum } })]),
    /A.*file1\.json#\/definitions\/A/,
  );
});

test("rejects unknown keywords, type arrays and non-local references", () => {
  assert.throws(
    () => emit(["A", root({ x: { type: "string", pattern: "^a$" } })]),
    /pattern.*file0\.json#\/properties\/x/,
  );
  assert.throws(
    () => emit(["A", root({ x: { type: ["string", "null"] } })]),
    /file0\.json#\/properties\/x/,
  );
  assert.throws(
    () => emit(["A", root({ x: { $ref: "other.json#/definitions/X" } })]),
    /file0\.json#\/properties\/x/,
  );
  assert.throws(
    () => emit(["A", root({ x: { $ref: "#/definitions/Missing" } })]),
    /Missing.*file0\.json#\/properties\/x/,
  );
});

test("rejects an assertion keyword beside a $ref", () => {
  const schema = root(
    { x: { $ref: "#/definitions/E", maxLength: 3 } },
    { definitions: { E: statusEnum } },
  );
  assert.throws(() => emit(["A", schema]), /beside \$ref: maxLength.*file0\.json#\/properties\/x/);
});

test("rejects a schema-valued additionalProperties", () => {
  const open = { type: "object", additionalProperties: { type: "string" } };
  assert.throws(
    () => emit(["A", root({ x: open })]),
    /additionalProperties.*file0\.json#\/properties\/x/,
  );
});

test("rejects a required property that is not declared", () => {
  const object = { type: "object", properties: {}, required: ["ghost"] };
  assert.throws(
    () => emit(["A", root({ x: object })]),
    /ghost is not declared.*file0\.json#\/properties\/x/,
  );
});

test("never copies schema prose", () => {
  const sentinel = "SENTINEL-PROSE-7f3a";
  const output = emit([
    "A",
    root(
      { x: { type: "string", description: sentinel, title: sentinel, default: sentinel } },
      {
        title: sentinel,
        description: sentinel,
        comment: sentinel,
        $comment: sentinel,
        javaType: sentinel,
        definitions: {
          E: { ...statusEnum, description: sentinel, $comment: sentinel, javaType: sentinel },
        },
      },
    ),
  ]);
  assert.doesNotMatch(output, new RegExp(sentinel));
});

test("orders types by name, whatever the input order", () => {
  const entries = [
    ["Zeta", root({}, { definitions: { Beta: statusEnum } })],
    ["Alpha", root({})],
  ];
  const output = emit(...entries);
  assert.equal(output, emit(...[...entries].reverse()));
  assert.deepEqual(
    [...output.matchAll(/export (?:type|interface) (\w+)/g)].map((match) => match[1]),
    ["Alpha", "Beta", "Zeta"],
  );
});

test("maps a schema made only of annotations to unknown", () => {
  const output = emit(["Data", root({ data: { description: "Open to implementation" } })]);
  assert.match(output, /readonly data\?: unknown;/);
  assert.throws(
    () => emit(["Data", root({ data: { maxLength: 3 } })]),
    /file0\.json#\/properties\/data/,
  );
});

test("maps each CALL action to its request and response root types", () => {
  const output = emitPayloadTypes(
    ["ResetRequest", "ResetResponse", "BootRequest", "BootResponse", "Stream"].map(
      (typeName, index) => ({ typeName, schema: root({}), source: `file${index}.json` }),
    ),
    ["Reset", "Boot"],
  ).replace(/\s+/g, " ");
  assert.match(
    output,
    /export interface CallRequests \{ Boot: BootRequest; Reset: ResetRequest; \}/,
  );
  assert.match(
    output,
    /export interface CallResponses \{ Boot: BootResponse; Reset: ResetResponse; \}/,
  );
  assert.doesNotMatch(output, /Stream;/);
});

test("rejects a CALL action without a request or response root type", () => {
  const entries = (...names) =>
    names.map((typeName) => ({ typeName, schema: root({}), source: `${typeName}.json` }));
  assert.throws(() => emitPayloadTypes(entries("ResetRequest"), ["Reset"]), /ResetResponse.*Reset/);
  assert.throws(() => emitPayloadTypes(entries("ResetResponse"), ["Reset"]), /ResetRequest.*Reset/);
});

test("maps each SEND action to its root type", () => {
  const entries = ["ResetRequest", "ResetResponse", "Stream"].map((typeName, index) => ({
    typeName,
    schema: root({}),
    source: `file${index}.json`,
  }));
  const output = emitPayloadTypes(entries, ["Reset"], ["Stream"]).replace(/\s+/g, " ");
  assert.match(output, /export interface SendPayloads \{ Stream: Stream; \}/);
  assert.doesNotMatch(output, /CallRequests \{[^}]*Stream/);
  const none = emitPayloadTypes(entries, ["Reset"], []).replace(/\s+/g, " ");
  assert.match(none, /export type SendPayloads = Record<never, never>;/);
  assert.doesNotMatch(emitPayloadTypes(entries, ["Reset"]), /SendPayloads/);
});

test("rejects a SEND action without a root type", () => {
  const entries = ["ResetRequest", "ResetResponse"].map((typeName) => ({
    typeName,
    schema: root({}),
    source: `${typeName}.json`,
  }));
  assert.throws(() => emitPayloadTypes(entries, ["Reset"], ["Stream"]), /No Stream root type/);
});

test("rejects a SEND map named like a schema type", () => {
  const entries = ["SendPayloads", "Stream"].map((typeName) => ({
    typeName,
    schema: root({}),
    source: `${typeName}.json`,
  }));
  assert.throws(
    () => emitPayloadTypes(entries, [], ["Stream"]),
    /Map SendPayloads clashes with a schema type/,
  );
  assert.throws(
    () => emitPayloadTypes(entries, [], []),
    /Map SendPayloads clashes with a schema type/,
  );
});

test("rejects a CALL map named like a schema type", () => {
  const entries = (...names) =>
    names.map((typeName) => ({ typeName, schema: root({}), source: `${typeName}.json` }));
  for (const map of ["CallRequests", "CallResponses"]) {
    assert.throws(
      () => emitPayloadTypes(entries(map, "AResponse", "ARequest"), ["A"]),
      new RegExp(`Map ${map} clashes with a schema type`),
    );
  }
});
