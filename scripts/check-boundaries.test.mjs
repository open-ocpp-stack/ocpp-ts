import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { checkGraph, checkRuntimeDependencies, moduleReferences } from "./check-boundaries.mjs";

test("collects static, re-export and literal dynamic import edges", () => {
  assert.deepEqual(
    moduleReferences(`import type { X } from "./a.js"; export * from "./b.js"; import("./c.js");`),
    ["./a.js", "./b.js", "./c.js"],
  );
});

test("allows the portable runtime graph", () => {
  checkGraph(
    new Map([
      ["index.ts", ["rpc/index.ts"]],
      ["rpc/index.ts", ["model/index.ts"]],
    ]),
    ["index.ts"],
  );
});

for (const [start, target, entries, expected] of [
  ["index.ts", "fast-xml-parser", ["index.ts"], /JSON entry point/],
  ["model/index.ts", "transports/soap.ts", [], /Model\/RPC/],
  ["rpc/index.ts", "@vendor/wsdl", [], /Model\/RPC/],
  ["wire/index.ts", "@vendor/ocpp-simulator", [], /SDK runtime/],
  ["toolkit/index.ts", "viewer/index.ts", [], /Toolkit/],
]) {
  test("rejects a transitive edge from " + start + " to " + target, () => {
    const graph = new Map([
      [start, ["shared.ts"]],
      ["shared.ts", [target]],
    ]);
    assert.throws(() => checkGraph(graph, entries), expected);
  });
}

test("allows the JSON Schema engine to depend on its own folder", () => {
  checkGraph(
    new Map([
      ["json-schema/index.ts", ["json-schema/compile.ts"]],
      ["json-schema/compile.ts", ["json-schema/formats.ts"]],
    ]),
    [],
  );
});

for (const [target, graph] of [
  ["model/index.ts", [["json-schema/index.ts", ["model/index.ts"]]]],
  ["node:fs", [["json-schema/compile.ts", ["node:fs"]]]],
  ["some-package", [["json-schema/formats.ts", ["some-package"]]]],
  [
    "a transitive wire/index.ts",
    [
      ["json-schema/a.ts", ["json-schema/b.ts"]],
      ["json-schema/b.ts", ["wire/index.ts"]],
    ],
  ],
]) {
  test("rejects a JSON Schema engine dependency on " + target, () => {
    assert.throws(() => checkGraph(new Map(graph), []), /JSON Schema engine dependency forbidden/);
  });
}

test("rejects runtime, optional, peer and bundled dependencies", () => {
  checkRuntimeDependencies({ devDependencies: { typescript: "6.0.3" } });
  for (const key of [
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
    "bundledDependencies",
    "bundleDependencies",
  ]) {
    assert.throws(
      () => checkRuntimeDependencies({ [key]: { xml2js: "1.0.0" } }),
      /zero runtime dependencies/,
    );
  }
});
