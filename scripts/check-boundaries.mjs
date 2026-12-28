import { readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
// TypeScript 7 ships no JavaScript API (#86).
import ts from "@typescript/typescript6";

const root = fileURLToPath(new URL("../", import.meta.url));
const sdk = join(root, "packages/sdk");
const sdkSource = join(sdk, "src");
const layer = (path) => path.split("/")[0];
const names = (path) => path.toLowerCase().split(/[^a-z0-9]+/);
const soap = (path) =>
  names(path).some((name) =>
    [
      "soap",
      "xml",
      "wsdl",
      "xml2js",
      "js2xml",
      "xmlbuilder",
      "xmlbuilder2",
      "xmldom",
      "libxmljs",
      "libxmljs2",
      "sax",
      "saxes",
      "expat",
    ].includes(name),
  );
// The generated payload types of OCPP-S, data contracts that the model may hold
// (ADR 0020): a SOAP name, and no SOAP or XML code. Their own imports are still
// checked, so they reach nothing with a SOAP name in turn.
const soapDataContracts = new Set(
  ["v12", "v15", "v16"].map((version) => `model/generated/${version}-soap.ts`),
);
const soapCode = (path) => soap(path) && !soapDataContracts.has(path);
// The only directory outside src/ a version's schema set may reach: 1.2 and 1.5
// read the schemas this project derives, later versions the vendored ones.
const schemaDirectories = new Map([
  ["v12", "../derived-schemas/v12/"],
  ["v15", "../derived-schemas/v15/"],
  ["v16", "../schemas/v16/"],
  ["v201", "../schemas/v201/"],
  ["v21", "../schemas/v21/"],
]);
const schemaSetModule = /^validation\/(?:generated\/)?(v\d+)\.ts$/;

const labMayImport = (path) =>
  path.startsWith("lab/") ||
  path.startsWith("model/") ||
  path.startsWith("transports/websocket/core/") ||
  path === "transports/http-body.ts" ||
  path === "rpc/ports.ts" ||
  path === "rpc/same-json.ts" ||
  path === "rpc/handshake.ts";

// What `/testing` imports directly is an allowlist too (#33, ADR 0018): the
// ports it controls and the adapter contract its faults wrap, never a
// session, an endpoint or a transport.
const testingMayImport = (path) =>
  path.startsWith("testing/") ||
  path === "rpc/ports.ts" ||
  path.startsWith("transports/websocket/core/");

const allowlists = [
  ["Lab", "lab", labMayImport],
  ["Testing", "testing", testingMayImport],
];

export function checkGraph(graph, entries) {
  // Without its rule, a new version could reach any other version's schemas.
  for (const path of graph.keys()) {
    if (!/^validation\/(?:generated\/|v\d)/.test(path)) continue;
    if (!schemaDirectories.has(schemaSetModule.exec(path)?.[1])) {
      throw new Error("No schema directory rule for " + path);
    }
  }
  const rules = [
    ["JSON entry point", (path) => entries.includes(path), soapCode],
    ["Model/RPC", (path) => ["model", "rpc"].includes(layer(path)), soapCode],
    ["SDK runtime", (path) => layer(path) !== "lab", (path) => names(path).includes("simulator")],
    // The Lab reaches a socket and the ports, never an endpoint, a session, a
    // schema set or a nominal transport (#32); and nothing reaches the Lab.
    [
      "Lab",
      (path) => layer(path) === "lab",
      (path) =>
        /^rpc\/(?:endpoint|session|engine|inbound|outbound|in-flight|history|handlers|middleware|operations|json-channel|orphans)\.ts$/.test(
          path,
        ) ||
        (path.startsWith("transports/") &&
          !path.startsWith("transports/websocket/core/") &&
          path !== "transports/http-body.ts") ||
        /^validation\/(?:generated\/|v\d)/.test(path),
    ],
    // Shared by the Lab and the SOAP channel, so it reaches neither, nor anything.
    ["HTTP body", (path) => path === "transports/http-body.ts", () => true],
    ["SDK outside the Lab", (path) => layer(path) !== "lab", (path) => layer(path) === "lab"],
    // Fault injection is for tests only: nothing nominal reaches it.
    [
      "SDK outside the testing entry point",
      (path) => layer(path) !== "testing",
      (path) => layer(path) === "testing",
    ],
    // Invalid and raw messages on a session (ADR 0023): no nominal module offers them.
    [
      "SDK outside the RPC testing entry point",
      (path) => path !== "rpc/testing.ts",
      (path) => path === "rpc/testing.ts",
    ],
    ["Toolkit", (path) => layer(path) === "toolkit", (path) => names(path).includes("viewer")],
    // The engine stays extractable: no other SDK layer, no node:* module, no package.
    [
      "JSON Schema engine",
      (path) => layer(path) === "json-schema",
      (path) => !path.startsWith("json-schema/"),
    ],
    // Adapters type the host's objects structurally: no package, no node:*,
    // no Bun module, so that the transport has no runtime dependency.
    [
      "WebSocket transport",
      (path) => path.startsWith("transports/websocket/"),
      (path) => !path.endsWith(".ts") || path.startsWith("../"),
    ],
    // What both transports share lives below them (rpc/identity-key.ts).
    [
      "Memory transport",
      (path) => path === "transports/memory.ts" || path === "transports/memory-link.ts",
      (path) => path.startsWith("transports/websocket/"),
    ],
    ["Validation", (path) => layer(path) === "validation", soapCode],
    // The validator receives a schema set; importing it loads no schema.
    ["Validation API", (path) => path === "validation/index.ts", (path) => path.startsWith("../")],
    // Importing one version's schema set never loads another version's schemas.
    ...[...schemaDirectories].map(([version, directory]) => [
      "Validation " + version + " schema",
      (path) => schemaSetModule.exec(path)?.[1] === version,
      (path) => path.startsWith("../") && !path.startsWith(directory),
    ]),
  ];
  // What the Lab and `/testing` import directly is an allowlist, so that a
  // module added later is outside it until someone puts it in (#32, #33); the
  // rules above still bound what those modules reach in turn.
  for (const [name, folder, mayImport] of allowlists) {
    for (const [from, targets] of graph) {
      if (layer(from) !== folder) continue;
      for (const target of targets) {
        if (!mayImport(target)) {
          throw new Error(name + " dependency not allowed: " + from + " -> " + target);
        }
      }
    }
  }
  for (const [name, applies, forbidden] of rules) {
    for (const start of graph.keys()) {
      if (!applies(start)) continue;
      const seen = new Set([start]);
      const paths = [[start]];
      while (paths.length) {
        const path = paths.pop();
        for (const target of graph.get(path.at(-1)) ?? []) {
          if (forbidden(target)) {
            throw new Error(name + " dependency forbidden: " + [...path, target].join(" -> "));
          }
          if (!seen.has(target)) {
            paths.push([...path, target]);
            seen.add(target);
          }
        }
      }
    }
  }
}

// The lower-layer fault adapter (#285) writes RFC 6455 frames and TLS records
// by hand, so it lives outside the package, among the tests: it reaches
// `node:*` and its own directory, never the SDK, and no SDK module reaches it.
export const lowerLayerDirectory = "test/lower-layer/";

export function checkLowerLayer(adapter, sdkGraph) {
  for (const [from, specifiers] of adapter) {
    for (const specifier of specifiers) {
      if (specifier.startsWith("node:")) continue;
      if (/^\.\/[a-z0-9-]+\.js$/.test(specifier)) continue;
      throw new Error("Lower-layer adapter dependency not allowed: " + from + " -> " + specifier);
    }
  }
  for (const [from, targets] of sdkGraph) {
    for (const target of targets) {
      if (target.includes(lowerLayerDirectory)) {
        throw new Error("Lower-layer adapter reached from the SDK: " + from + " -> " + target);
      }
    }
  }
}

export function checkRuntimeDependencies(manifest) {
  // A zero-dependency artifact also excludes SOAP stack dependencies of any name.
  for (const key of [
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
    "bundledDependencies",
    "bundleDependencies",
  ]) {
    if (Object.keys(manifest[key] ?? {}).length) {
      throw new Error("M0 SDK must have zero runtime dependencies: " + key);
    }
  }
}

export function moduleReferences(source) {
  const { importedFiles, referencedFiles, typeReferenceDirectives } = ts.preProcessFile(
    source,
    true,
    true,
  );
  return [...importedFiles, ...referencedFiles, ...typeReferenceDirectives].map(
    ({ fileName }) => fileName,
  );
}

export function checkBoundaries() {
  const manifest = JSON.parse(readFileSync(join(sdk, "package.json"), "utf8"));
  checkRuntimeDependencies(manifest);
  const config = ts.readConfigFile(join(root, "tsconfig.json"), ts.sys.readFile);
  if (config.error)
    throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  const entries = new Map(
    Object.entries(manifest.exports)
      // A path alone is a file that ships as it is, not a module.
      .filter(([, value]) => typeof value !== "string")
      .map(([key, value]) => [
        key === "." ? manifest.name : manifest.name + key.slice(1),
        value.import.replace(/^\.\/dist\//, "").replace(/\.js$/, ".ts"),
      ]),
  );
  const files = readdirSync(sdkSource, { recursive: true, withFileTypes: true });
  const graph = new Map();
  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith(".ts")) continue;
    const path = join(file.parentPath, file.name);
    const from = relative(sdkSource, path).split(sep).join("/");
    const dependencies = moduleReferences(readFileSync(path, "utf8")).map((specifier) => {
      if (entries.has(specifier)) return entries.get(specifier);
      const result = ts.resolveModuleName(
        specifier,
        path,
        options,
        ts.sys,
        undefined,
        undefined,
        ts.ModuleKind.ESNext,
      );
      const local = result.resolvedModule?.resolvedFileName;
      if (local) {
        const target = relative(sdkSource, local).split(sep).join("/");
        if (!target.startsWith("../")) return target;
      }
      if (specifier.startsWith(".") || isAbsolute(specifier)) {
        return relative(sdkSource, resolve(dirname(path), specifier))
          .split(sep)
          .join("/");
      }
      return specifier;
    });
    graph.set(from, dependencies);
  }
  checkGraph(graph, [...entries.values()]);
  const lowerLayer = join(sdk, lowerLayerDirectory);
  const adapter = new Map(
    readdirSync(lowerLayer)
      .filter((name) => name.endsWith(".ts"))
      .map((name) => [
        lowerLayerDirectory + name,
        moduleReferences(readFileSync(join(lowerLayer, name), "utf8")),
      ]),
  );
  if (adapter.size === 0) throw new Error("No lower-layer adapter in " + lowerLayerDirectory);
  checkLowerLayer(adapter, graph);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  checkBoundaries();
