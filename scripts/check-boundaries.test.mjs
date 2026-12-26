import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  checkBoundaries,
  checkGraph,
  checkLowerLayer,
  checkRuntimeDependencies,
  moduleReferences,
} from "./check-boundaries.mjs";

const versionDirectories = [
  ["v12", "../derived-schemas/v12"],
  ["v15", "../derived-schemas/v15"],
  ["v16", "../schemas/v16"],
  ["v201", "../schemas/v201"],
  ["v21", "../schemas/v21"],
];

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

test("allows the generated OCPP-S payload types in the model, and only them", () => {
  checkGraph(
    new Map([
      ["index.ts", ["model/index.ts"]],
      [
        "model/index.ts",
        ["v12", "v15", "v16"].map((version) => `model/generated/${version}-soap.ts`),
      ],
      ["model/generated/v12-soap.ts", ["model/generated/v12.ts"]],
      ["model/generated/v15-soap.ts", ["model/generated/v15.ts"]],
      ["model/generated/v16-soap.ts", ["model/generated/v16.ts"]],
    ]),
    ["index.ts"],
  );
  // They reach no SOAP code in turn, and no other SOAP name passes.
  for (const graph of [
    [
      ["model/index.ts", ["model/generated/v16-soap.ts"]],
      ["model/generated/v16-soap.ts", ["transports/soap.ts"]],
    ],
    [["model/index.ts", ["model/generated/v201-soap.ts"]]],
  ]) {
    assert.throws(() => checkGraph(new Map(graph), []), /Model\/RPC dependency forbidden/);
  }
});

for (const [start, target, entries, expected] of [
  ["index.ts", "fast-xml-parser", ["index.ts"], /JSON entry point/],
  ["model/index.ts", "transports/soap.ts", [], /Model\/RPC/],
  ["rpc/index.ts", "@vendor/wsdl", [], /Model\/RPC/],
  ["wire/index.ts", "@vendor/ocpp-simulator", [], /SDK runtime/],
  ["toolkit/index.ts", "viewer/index.ts", [], /Toolkit/],
  ["transports/memory.ts", "transports/websocket/core/identity.ts", [], /Memory transport/],
  ["lab/index.ts", "rpc/endpoint.ts", [], /Lab/],
  ["lab/index.ts", "rpc/session.ts", [], /Lab/],
  ["lab/index.ts", "transports/websocket/listen.ts", [], /Lab/],
  ["lab/index.ts", "validation/v16.ts", [], /Lab/],
  ["rpc/index.ts", "lab/connection.ts", [], /SDK outside the Lab/],
  ["transports/http-body.ts", "rpc/ports.ts", [], /HTTP body/],
  ["index.ts", "rpc/testing.ts", ["index.ts"], /SDK outside the RPC testing entry point/],
]) {
  test("rejects a transitive edge from " + start + " to " + target, () => {
    const graph = new Map([
      [start, ["shared.ts"]],
      ["shared.ts", [target]],
    ]);
    assert.throws(() => checkGraph(graph, entries), expected);
  });
}

test("allows the Lab to reach a socket, the ports and the model", () => {
  checkGraph(
    new Map([
      ["lab/index.ts", ["lab/connection.ts", "rpc/ports.ts", "rpc/same-json.ts", "model/index.ts"]],
      ["lab/connection.ts", ["transports/websocket/core/socket.ts", "transports/http-body.ts"]],
    ]),
    [],
  );
});

for (const target of [
  "rpc/index.ts",
  "rpc/validation-policy.ts",
  "validation/index.ts",
  "wire/index.ts",
  "node:net",
]) {
  test("rejects a direct Lab import of " + target + " outside its allowlist", () => {
    assert.throws(
      () => checkGraph(new Map([["lab/connection.ts", [target]]]), []),
      /Lab dependency not allowed/,
    );
  });
}

for (const target of [
  "rpc/index.ts",
  "rpc/session.ts",
  "transports/websocket/connect.ts",
  "lab/index.ts",
]) {
  test("rejects a direct testing import of " + target + " outside its allowlist", () => {
    assert.throws(
      () => checkGraph(new Map([["testing/faults.ts", [target]]]), []),
      /Testing dependency not allowed/,
    );
  });
}

test("allows testing to import the ports and the adapter contract", () => {
  checkGraph(
    new Map([["testing/faults.ts", ["rpc/ports.ts", "transports/websocket/core/socket.ts"]]]),
    [],
  );
});

test("rejects a nominal module that reaches testing", () => {
  assert.throws(
    () =>
      checkGraph(
        new Map([
          ["rpc/session.ts", ["rpc/ports.ts"]],
          ["rpc/ports.ts", ["testing/faults.ts"]],
        ]),
        [],
      ),
    /SDK outside the testing entry point dependency forbidden/,
  );
});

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

test("allows a validation version module to reach its own version's schemas", () => {
  checkGraph(
    new Map([
      ["validation/v201.ts", ["validation/generated/v201.ts", "validation/schemas.ts"]],
      ["validation/generated/v201.ts", ["../schemas/v201/AuthorizeRequest.json"]],
      ["validation/schemas.ts", ["model/index.ts"]],
    ]),
    ["validation/v201.ts"],
  );
});

for (const [version, directory] of versionDirectories) {
  test("allows validation " + version + " to reach " + directory, () => {
    const graph = [["validation/generated/" + version + ".ts", [directory + "/Authorize.json"]]];
    checkGraph(new Map(graph), []);
  });

  for (const foreign of [
    ...versionDirectories.map(([, other]) => other).filter((other) => other !== directory),
    // The same version under the other root.
    directory.startsWith("../schemas/") ? "../derived-schemas/" + version : "../schemas/" + version,
    // Another version of a name this one starts with, and a root of any name.
    directory + "0",
    "../other-schemas/" + version,
  ]) {
    test("rejects validation " + version + " reaching " + foreign, () => {
      for (const start of ["validation/", "validation/generated/"]) {
        const graph = new Map([
          [start + version + ".ts", ["validation/schemas.ts"]],
          ["validation/schemas.ts", [foreign + "/Authorize.json"]],
        ]);
        assert.throws(
          () => checkGraph(graph, []),
          new RegExp("Validation " + version + " schema dependency forbidden"),
        );
      }
    });
  }
}

for (const path of [
  "validation/generated/v99.ts",
  "validation/generated/legacy.ts",
  "validation/v99.ts",
]) {
  test("rejects " + path + " while its version has no schema directory rule", () => {
    assert.throws(
      () => checkGraph(new Map([[path, []]]), []),
      new RegExp("No schema directory rule for " + path),
    );
  });
}

for (const [name, graph] of [
  ["directly", [["validation/generated/v16.ts", ["../schemas/v21/AuthorizeRequest.json"]]]],
  [
    "through a shared module",
    [
      ["validation/v21.ts", ["validation/schemas.ts"]],
      ["validation/schemas.ts", ["../schemas/v201/AuthorizeRequest.json"]],
    ],
  ],
  [
    "through another version module",
    [
      ["validation/v201.ts", ["validation/generated/v16.ts"]],
      ["validation/generated/v16.ts", ["../schemas/v16/Authorize.json"]],
    ],
  ],
]) {
  test("rejects a validation version module reaching another version's schemas " + name, () => {
    assert.throws(() => checkGraph(new Map(graph), []), /Validation .* dependency forbidden/);
  });
}

test("allows the validation API to reach the engine, the codes and the model", () => {
  checkGraph(
    new Map([
      [
        "validation/index.ts",
        ["json-schema/index.ts", "validation/codes.ts", "validation/schemas.ts", "model/index.ts"],
      ],
      ["validation/codes.ts", ["validation/schemas.ts", "model/index.ts"]],
    ]),
    ["validation/index.ts"],
  );
});

for (const [name, graph] of [
  ["directly", [["validation/index.ts", ["../schemas/v16/Authorize.json"]]]],
  ["of the derived root", [["validation/index.ts", ["../derived-schemas/v12/Authorize.json"]]]],
  [
    "through a version module",
    [
      ["validation/index.ts", ["validation/v21.ts"]],
      ["validation/v21.ts", ["validation/generated/v21.ts"]],
      ["validation/generated/v21.ts", ["../schemas/v21/AuthorizeRequest.json"]],
    ],
  ],
]) {
  test("rejects the validation API reaching a schema file " + name, () => {
    assert.throws(() => checkGraph(new Map(graph), []), /Validation API dependency forbidden/);
  });
}

test("rejects a validation dependency on SOAP", () => {
  const graph = new Map([
    ["validation/index.ts", ["validation/shared.ts"]],
    ["validation/shared.ts", ["transports/soap.ts"]],
  ]);
  assert.throws(() => checkGraph(graph, []), /Validation dependency forbidden/);
});

test("allows the WebSocket transport to reach the RPC and model layers", () => {
  checkGraph(
    new Map([
      ["transports/websocket/index.ts", ["transports/websocket/listen.ts"]],
      ["transports/websocket/listen.ts", ["rpc/endpoint.ts", "model/index.ts"]],
    ]),
    ["transports/websocket/index.ts"],
  );
});

for (const target of ["ws", "node:http", "bun", "undici", "@vendor/websocket"]) {
  test("rejects a WebSocket transport dependency on " + target, () => {
    const graph = new Map([
      ["transports/websocket/index.ts", ["transports/websocket/adapters/ws-server.ts"]],
      ["transports/websocket/adapters/ws-server.ts", [target]],
    ]);
    assert.throws(() => checkGraph(graph, []), /WebSocket transport dependency forbidden/);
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

test("lets the lower-layer adapter import node:* and its own directory only (#285)", () => {
  const sdk = new Map([["index.ts", ["rpc/session.ts"]]]);
  checkLowerLayer(new Map([["test/lower-layer/a.ts", ["node:net", "./frames.js"]]]), sdk);
  for (const specifier of ["../src/index.js", "ws", "../websocket-loopback.js", "./sub/x.js"]) {
    assert.throws(
      () => checkLowerLayer(new Map([["test/lower-layer/a.ts", [specifier]]]), sdk),
      /Lower-layer adapter dependency not allowed/,
    );
  }
});

test("refuses an SDK module that reaches the lower-layer adapter", () => {
  assert.throws(
    () =>
      checkLowerLayer(new Map(), new Map([["transports/x.ts", ["../test/lower-layer/frames.ts"]]])),
    /Lower-layer adapter reached from the SDK/,
  );
});

test("holds for the tree as it is", () => {
  checkBoundaries();
});
