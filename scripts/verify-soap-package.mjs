// Packs the SOAP package, checks what it ships, and runs it from a clean Node.js
// consumer next to the packed SDK. The JSON-only consumer and the SDK's own
// tarball are verify-package.mjs's: this one only adds the opt-in install.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { publint } from "publint";
import { formatMessage } from "publint/utils";

const root = fileURLToPath(new URL("../", import.meta.url));
const sdk = join(root, "packages", "sdk");
const soap = join(root, "packages", "soap");
const require = createRequire(import.meta.url);
const typescript = require.resolve("typescript/package.json");
const tsc = join(dirname(typescript), require(typescript).bin.tsc);
const manifest = JSON.parse(readFileSync(join(soap, "package.json"), "utf8"));

const run = (binary, arguments_, cwd = root) => {
  try {
    return execFileSync(binary, arguments_, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    throw new Error(
      `${binary} ${arguments_.join(" ")} failed\n${error.stdout ?? ""}${error.stderr ?? ""}`,
    );
  }
};

// The modules the package ships, each with its declarations.
const modules = [
  "index",
  "v12",
  "v15",
  "v16",
  "codec",
  "channel",
  "dialect",
  "lexical",
  "validation",
  "xml",
  "generated/v12",
  "generated/v15",
  "generated/v16",
  "transport",
  "csms",
  "station",
  "http",
  "callbacks",
  "offer",
];
// The SDK entry points a module may load at run time (ADR 0017): the channel
// needs NotTransmittedError, whose `instanceof` the SDK's engine relies on, and
// the bounded body reader, both from the transport SPI and from nowhere else.
// The endpoints open sessions through it, and a SOAP offer is defined through
// it (ADR 0020). The codec loads none. Any other
// import of the SDK is a type.
const spi = ["@open-ocpp-stack/ocpp-ts/rpc/transport"];
const runtimeImports = { channel: spi, csms: spi, station: spi, http: spi, offer: spi };
const expected = [
  "LICENSE",
  "README.md",
  "package.json",
  ...modules.flatMap((path) => [`dist/${path}.d.ts`, `dist/${path}.js`]),
].sort();

run(process.execPath, [tsc, "-p", "packages/sdk/tsconfig.build.json"]);
run(process.execPath, [tsc, "-p", "packages/soap/tsconfig.build.json"]);
assert.deepEqual(Object.keys(manifest.dependencies), ["fast-xml-parser"]);
assert.deepEqual(Object.keys(manifest.peerDependencies), ["@open-ocpp-stack/ocpp-ts"]);
const sdkVersion = JSON.parse(readFileSync(join(sdk, "package.json"), "utf8")).version;
assert.equal(manifest.peerDependencies["@open-ocpp-stack/ocpp-ts"], sdkVersion);

const scratch = mkdtempSync(join(tmpdir(), "ocpp-soap-consumer-"));
try {
  const pack = (directory) =>
    JSON.parse(
      run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", scratch], directory),
    )[0];
  const artifact = pack(soap);
  const sdkArtifact = pack(sdk);
  assert.equal(artifact.name, manifest.name);
  const packed = artifact.files.map(({ path }) => path).sort();
  assert.deepEqual(packed, expected, "Packed file allowlist changed");
  assert.deepEqual(readFileSync(join(soap, "LICENSE")), readFileSync(join(root, "LICENSE")));
  for (const path of modules) {
    const source = readFileSync(join(soap, "dist", `${path}.js`), "utf8");
    // An allowlist: the SDK is loaded at run time only where it must be.
    const loaded = [...source.matchAll(/from "(@open-ocpp-stack\/ocpp-ts[^"]*)"/g)].map(
      ([, specifier]) => specifier,
    );
    assert.deepEqual(
      loaded.sort(),
      runtimeImports[path] ?? [],
      `dist/${path}.js loads the SDK beyond its allowlist`,
    );
  }
  const archive = join(scratch, artifact.filename);
  const { messages, pkg } = await publint({
    pack: { tarball: new Uint8Array(readFileSync(archive)).buffer },
  });
  assert.deepEqual(
    messages.map((message) => formatMessage(message, pkg)),
    [],
    "publint diagnostics",
  );

  const consumer = join(scratch, "consumer");
  mkdirSync(consumer);
  writeFileSync(
    join(consumer, "package.json"),
    JSON.stringify({ name: "soap-consumer", private: true, type: "module" }),
  );
  run(
    "npm",
    [
      "install",
      "--no-audit",
      "--no-fund",
      "--ignore-scripts",
      join(scratch, sdkArtifact.filename),
      archive,
    ],
    consumer,
  );
  writeFileSync(
    join(consumer, "exchange.mjs"),
    [
      'import { decodeSoap, encodeSoapRequest, encodeSoapResponse } from "@open-ocpp-stack/ocpp-ts-soap";',
      'import { dialect } from "@open-ocpp-stack/ocpp-ts-soap/v16";',
      "const call = encodeSoapRequest(dialect, {",
      '  sender: "station", action: "Heartbeat", chargeBoxIdentity: "CP1", payload: {},',
      '  addressing: { messageId: "urn:uuid:1", to: "http://csms.example/" },',
      "});",
      'const request = decodeSoap(dialect, call.value, { role: "csms" });',
      "const answer = encodeSoapResponse(dialect, {",
      '  requester: "station", action: "Heartbeat", payload: { currentTime: "2026-01-01T00:00:00Z" },',
      "  addressing: { relatesTo: request.value.addressing.messageId },",
      "});",
      'const response = decodeSoap(dialect, answer.value, { role: "station" });',
      "console.log(JSON.stringify({ request: request.value.action, response: response.value.payload }));",
    ].join("\n"),
  );
  const result = JSON.parse(run(process.execPath, ["exchange.mjs"], consumer));
  // The channel's run-time imports resolve to the packed SDK installed beside it,
  // and its rejection is the class that SDK's engine recognizes.
  writeFileSync(
    join(consumer, "channel.mjs"),
    [
      'import { NotTransmittedError } from "@open-ocpp-stack/ocpp-ts/rpc";',
      'import { NotTransmittedError as Spi } from "@open-ocpp-stack/ocpp-ts/rpc/transport";',
      'import { createSoapChannel } from "./node_modules/@open-ocpp-stack/ocpp-ts-soap/dist/channel.js";',
      'import { dialect } from "@open-ocpp-stack/ocpp-ts-soap/v16";',
      "const { channel } = createSoapChannel({",
      '  dialect, role: "station", identity: "CP1", fetch: fetch, destination: () => undefined,',
      "});",
      'const encoded = channel.encode({ kind: "call", messageId: "1", action: "Heartbeat", payload: {} });',
      "console.log(JSON.stringify({ notTransmitted: encoded.error instanceof NotTransmittedError, same: Spi === NotTransmittedError }));",
    ].join("\n"),
  );
  assert.deepEqual(JSON.parse(run(process.execPath, ["channel.mjs"], consumer)), {
    notTransmitted: true,
    same: true,
  });
  // The public transport entry point, from a clean consumer: a station and a
  // CSMS of the packed packages, the station's fetch handing its requests over.
  writeFileSync(
    join(consumer, "loop.mjs"),
    [
      'import { call, onCall } from "@open-ocpp-stack/ocpp-ts/rpc";',
      'import { createSoapCsms, createSoapStation, defineSoapOffer } from "@open-ocpp-stack/ocpp-ts-soap/transport";',
      "const offers = [defineSoapOffer()];",
      "const csms = createSoapCsms({",
      "  offers, authenticate: () => ({}), authorizeIdentity: () => true, acceptCallback: () => false,",
      '  onSession: (session) => onCall(session, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" })),',
      "});",
      "const station = createSoapStation({",
      '  offers, identity: "CP1", csmsUrl: "https://csms.example/ocpp", authenticate: () => undefined,',
      "  fetch: async (url, init) => {",
      "    const body = new Response(init.body).body;",
      "    const answer = await csms.handle({ method: init.method, headers: new Headers(init.headers), body });",
      "    return new Response(answer.body, { status: answer.status, headers: answer.headers });",
      "  },",
      "});",
      'const outcome = await call(station.session, "Heartbeat", {});',
      "station.close(); csms.close();",
      "console.log(JSON.stringify(outcome));",
    ].join("\n"),
  );
  assert.deepEqual(JSON.parse(run(process.execPath, ["loop.mjs"], consumer)), {
    ok: true,
    value: { currentTime: "2026-01-01T00:00:00Z" },
  });
  assert.deepEqual(result, {
    request: "Heartbeat",
    response: { currentTime: "2026-01-01T00:00:00Z" },
  });
  const tree = JSON.parse(run("npm", ["ls", "--all", "--json"], consumer));
  assert.deepEqual(Object.keys(tree.dependencies).sort(), [
    "@open-ocpp-stack/ocpp-ts",
    manifest.name,
  ]);
  assert.deepEqual(tree.dependencies["@open-ocpp-stack/ocpp-ts"].dependencies ?? {}, {});
  // The peer resolves to the SDK installed beside it, not to a copy of its own.
  const own = tree.dependencies[manifest.name].dependencies;
  assert.deepEqual(Object.keys(own).sort(), ["@open-ocpp-stack/ocpp-ts", "fast-xml-parser"]);
  assert.equal(own["@open-ocpp-stack/ocpp-ts"].version, sdkVersion);
  assert.equal(own["@open-ocpp-stack/ocpp-ts"].dependencies, undefined);
  console.log(
    JSON.stringify({ artifact: artifact.filename, files: packed, exchange: result }, null, 2),
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
