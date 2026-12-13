// Runs the SOAP transport of the built packages against the Java-OCA-OCPP
// 1.6S peers of scripts/interop/soap/java-oca (#31, lot 5) and writes the
// normalised evidence of each cell.
//
//   bun run build
//   node scripts/interop/soap/run-soap.mjs NEW_OUTPUT_DIRECTORY [--write-evidence] [--peer java|steve]
//
// SteVe (scripts/interop/soap/steve/compose.yaml, up beforehand) is the
// reference CSMS: its cell asserts that every exchange succeeds. The cells of
// the peer named by `--peer` run, Java-OCA-OCPP's by default.
//
// Java-OCA-OCPP is negative evidence (owner's decision, 2026-12-13; #337): its
// wire is not OCPP-S 1.6 (WS-Addressing 2004/08, a bare `From`, a bare-UUID
// `MessageID`, bodies of the other service's namespace, a `To` compared as a
// string), so a cell asserts that no exchange succeeds and how each side fails,
// never a success. The committed evidence is in docs/interop/evidence/soap/;
// a run that differs from it fails in CI. Needs `java` (17+) and `mvn`. Exits
// 1 when a cell or the build failed, 2 on a usage error.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const peers = join(root, "scripts", "interop", "soap", "java-oca");
const committedEvidence = join(root, "docs", "interop", "evidence", "soap");
const usage =
  "Usage: node scripts/interop/soap/run-soap.mjs NEW_OUTPUT_DIRECTORY [--write-evidence] [--peer java|steve]";
/** SteVe's OCPP-S endpoint, as compose.yaml publishes it. */
const STEVE_URL = "http://127.0.0.1:8180/steve/services/CentralSystemService";
const steveCompose = join(root, "scripts", "interop", "soap", "steve", "compose.yaml");

// The built packages, by path: the SOAP package's import of the SDK resolves to
// the same files, so the classes are the same.
const sdk = (path) => import(join(root, "packages", "sdk", "dist", path));
const soap = (path) => import(join(root, "packages", "soap", "dist", path));

/** How long a CALL of either side waits for its answer. */
const CALL_MS = 5_000;
/** How long a cell may last before it is a failure. */
const CELL_MS = 60_000;

/** `{ out, writeEvidence, peer }`, or a TypeError on misuse. */
export function parseArguments(argv) {
  const positional = [];
  let writeEvidence = false;
  let peer;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--write-evidence") writeEvidence = true;
    else if (argument === "--peer" && peer === undefined) {
      peer = argv[(index += 1)];
      if (peer !== "java" && peer !== "steve") throw new TypeError(usage);
    } else if (argument.startsWith("--")) throw new TypeError(usage);
    else positional.push(argument);
  }
  if (positional.length !== 1) throw new TypeError(usage);
  return { out: positional[0], writeEvidence, peer: peer ?? "java" };
}

/**
 * The evidence of a cell without what changes from run to run: ports, ids and
 * times. Keys are sorted, so that two runs compare byte for byte.
 */
export function normalise(value) {
  if (Array.isArray(value)) return value.map(normalise);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, normalise(value[key])]),
    );
  }
  if (typeof value !== "string") return value;
  return value
    .replace(/127\.0\.0\.1:\d+/g, "127.0.0.1:<port>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)/g, "<time>");
}

/** The SOAP Fault of an answer body, as its code and first subcode, or undefined. */
export function faultOf(body) {
  const code = /<s:Code><s:Value>s:(\w+)<\/s:Value>/.exec(body)?.[1];
  if (code === undefined) return undefined;
  const subcode = /<s:Subcode><s:Value[^>]*>\w+:(\w+)<\/s:Value>/.exec(body)?.[1];
  return subcode === undefined ? { code } : { code, subcode };
}

/** A peer's SOAP 1.2 Fault, whatever its prefixes: its code and first subcode. */
export function faultOf12(body) {
  const code = /<(?:\w+:)?Code>\s*<(?:\w+:)?Value>(?:\w+:)?(\w+)<\/(?:\w+:)?Value>/.exec(body)?.[1];
  if (code === undefined) return undefined;
  const subcode = /<(?:\w+:)?Subcode>\s*<(?:\w+:)?Value[^>]*>(?:[\w-]+:)?(\w+)</.exec(body)?.[1];
  return subcode === undefined ? { code } : { code, subcode };
}

const listen = (host, handler) =>
  new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, host, () => resolve(server));
  });

const portOf = (server) => server.address().port;

/** Serves `handle` (a SOAP transport's) on a Node HTTP server, and records each answer. */
function serveSoap(handle, answers, host = "127.0.0.1") {
  return listen(host, async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const bytes = new Uint8Array(Buffer.concat(chunks));
    const answer = await handle({
      method: request.method,
      headers: { get: (name) => request.headers[name.toLowerCase()] ?? null },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
    });
    const fault = faultOf(answer.body);
    answers.push({ status: answer.status, ...(fault && { fault }) });
    response.writeHead(answer.status, answer.headers).end(answer.body);
  });
}

/** Starts a peer class with `args`; resolves its events once `until` matches one, or at exit. */
function runPeer(classpath, main, args, until) {
  const child = spawn("java", ["-cp", classpath, main, ...args], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const events = [];
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const reached = new Promise((resolve) => {
    createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        events.push(JSON.parse(line));
      } catch {
        return;
      }
      if (until?.(events.at(-1))) resolve();
    });
    child.on("exit", resolve);
  });
  return { child, events, reached, stderr: () => stderr };
}

function build() {
  const run = spawnSync(
    "mvn",
    ["-q", "-B", "package", "dependency:build-classpath", "-Dmdep.outputFile=target/classpath.txt"],
    { cwd: peers, stdio: ["ignore", "inherit", "inherit"] },
  );
  if (run.status !== 0) throw new Error("The Java-OCA-OCPP peers did not build");
  return [
    join(peers, "target", "java-oca-ocpp16s-peers-0.jar"),
    readFileSync(join(peers, "target", "classpath.txt"), "utf8").trim(),
  ].join(":");
}

const within = (promise, ms, what) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${what} took more than ${ms} ms`)), ms).unref(),
    ),
  ]);

/**
 * The SDK's station calling `csmsUrl`, its own service on `host`, advertised
 * as `advertised`: a BootNotification, a Heartbeat and a StatusNotification.
 */
async function station({ csmsUrl, host, advertised, identity = "CP1" }) {
  const { call, defineOffer } = await sdk("rpc/index.js");
  const { schemas } = await sdk("validation/v16.js");
  const { createSoapStation } = await soap("transport.js");
  const answers = [];
  let created;
  const own = await serveSoap((request) => created.handle(request), answers, host);
  const sent = [];
  const received = [];
  const raw = [];
  created = createSoapStation({
    offers: [defineOffer({ version: "1.6", binding: "soap", schemas })],
    identity,
    csmsUrl,
    from: `http://${advertised}:${portOf(own)}/`,
    allowInsecureHttp: true,
    authenticate: () => ({}),
    deadlines: { responseMs: CALL_MS },
    fetch: async (url, init) => {
      sent.push({ action: /action="([^"]+)"/.exec(init.headers["content-type"])?.[1] });
      const response = await fetch(url, init);
      // What the peer answered, read on a copy: the transport reads the original.
      const body = await response.clone().text();
      received.push({
        status: response.status,
        contentType: response.headers.get("content-type"),
        wsaAction: /<(?:\w+:)?Action\b[^>]*>([^<]*)</.exec(body)?.[1],
        ...(faultOf12(body) && { fault: faultOf12(body) }),
      });
      raw.push(body);
      return response;
    },
  });
  const outcome = (action, result) =>
    result.ok
      ? {
          action,
          ok: true,
          ...(result.value.status !== undefined && { status: result.value.status }),
        }
      : {
          action,
          ok: false,
          kind: result.error.kind,
          // The SDK's own words, or the code and subcodes of a Fault.
          ...(typeof result.error.message === "string" && { message: result.error.message }),
          ...(result.error.code !== undefined && { code: result.error.code }),
          ...(result.error.details?.subcodes && {
            subcodes: result.error.details.subcodes.map(({ local }) => local),
          }),
        };
  const sdkEvents = [];
  for (const [action, payload] of [
    ["BootNotification", { chargePointVendor: "ocpp-ts", chargePointModel: "interop" }],
    ["Heartbeat", {}],
    ["StatusNotification", { connectorId: 0, errorCode: "NoError", status: "Available" }],
  ]) {
    sdkEvents.push(outcome(action, await call(created.session, action, payload)));
  }
  created.close();
  own.close();
  return { sdk: sdkEvents, sent, received, answers, raw };
}

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** S-oca-16: the SDK's station calls the Java-OCA-OCPP CSMS. */
async function stationCell(classpath) {
  const port = await freePort();
  const peer = runPeer(
    classpath,
    "interop.Csms",
    [String(port)],
    (event) => event.event === "ready",
  );
  await within(peer.reached, 30_000, "The CSMS start");
  try {
    const result = await station({
      csmsUrl: `http://127.0.0.1:${port}/`,
      host: "127.0.0.1",
      advertised: "127.0.0.1",
    });
    return { ...result, peer: peer.events };
  } finally {
    peer.child.kill();
  }
}

/**
 * Registers `identity` in SteVe's database. SteVe auto-registers an unknown
 * station at its WebSocket handshake only: over SOAP, the BootNotification of
 * a station that is not in the database is Rejected (SteVe 3.15.0,
 * CentralSystemService16_Service.bootNotification reads the registration
 * without registering).
 */
function registerAtSteve(identity) {
  const run = spawnSync(
    "docker",
    [
      "compose",
      "-f",
      steveCompose,
      "exec",
      "-T",
      "steve-db",
      "mariadb",
      "-usteve",
      "-pchangeme",
      "stevedb",
      "-e",
      `INSERT IGNORE INTO charge_box (charge_box_id) VALUES ('${identity}')`,
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  if (run.status !== 0) throw new Error(`${identity} could not be registered at SteVe`);
}

const atSteve = (identity) =>
  station({ csmsUrl: STEVE_URL, host: "0.0.0.0", advertised: "host.docker.internal", identity });

/** S-steve-16: the SDK's station, registered beforehand, calls SteVe. */
function steveCell() {
  registerAtSteve("CP1");
  return atSteve("CP1");
}

/** S-steve-16-unknown: a station SteVe does not know calls it. */
function steveUnknownCell() {
  return atSteve("CP-UNKNOWN");
}

/** C-oca-16: the Java-OCA-OCPP station calls the SDK's CSMS. */
async function csmsCell(classpath) {
  const { defineOffer, onCall, onEvent } = await sdk("rpc/index.js");
  const { schemas } = await sdk("validation/v16.js");
  const { createSoapCsms } = await soap("transport.js");
  const answers = [];
  const events = [];
  const csms = createSoapCsms({
    offers: [defineOffer({ version: "1.6", binding: "soap", schemas })],
    authenticate: () => ({}),
    authorizeIdentity: () => true,
    acceptCallback: () => true,
    allowInsecureHttp: true,
    onSession: (session) => {
      onCall(session, "BootNotification", () => ({
        status: "Accepted",
        currentTime: new Date().toISOString(),
        interval: 300,
      }));
      onCall(session, "Heartbeat", () => ({ currentTime: new Date().toISOString() }));
    },
  });
  onEvent(
    csms.endpoint,
    "logical-connection-opened",
    () => void events.push({ event: "session-opened" }),
  );
  const server = await serveSoap(csms.handle, answers);
  const own = await freePort();
  const peer = runPeer(classpath, "interop.Station", [
    `http://127.0.0.1:${portOf(server)}/`,
    `http://127.0.0.1:${own}`,
    String(CALL_MS),
  ]);
  await within(peer.reached, CELL_MS, "The station");
  csms.close();
  server.close();
  return { sdk: events, answers, peer: peer.events };
}

/** What a positive cell requires: every CALL of the SDK answered, the boot accepted. */
export function allSucceeded(result) {
  const problems = result.sdk
    .filter((outcome) => !outcome.ok)
    .map((outcome) => `${outcome.action} failed: ${outcome.kind}`);
  const boot = result.sdk.find((outcome) => outcome.action === "BootNotification");
  if (boot === undefined) problems.push("no BootNotification was sent");
  else if (boot.ok && boot.status !== "Accepted") problems.push(`boot ${boot.status}`);
  return problems;
}

/**
 * What the cell of a station SteVe does not know requires: its boot Rejected,
 * and every later CALL refused, never answered.
 */
export function refusedAsUnknown(result) {
  const [boot, ...rest] = result.sdk;
  const problems = [];
  if (boot?.action !== "BootNotification" || !boot.ok || boot.status !== "Rejected") {
    problems.push("the boot was not Rejected");
  }
  for (const outcome of rest) {
    if (outcome.ok) problems.push(`the SDK's ${outcome.action} succeeded`);
  }
  if (rest.length === 0) problems.push("no CALL followed the boot");
  return problems;
}

/**
 * What a negative cell requires: no exchange succeeded on either side, so that
 * a peer starting to interoperate shows as a change, never as a silent pass.
 */
export function noneSucceeded(result) {
  const problems = [];
  for (const outcome of result.sdk) {
    if (outcome.ok) problems.push(`the SDK's ${outcome.action} succeeded`);
  }
  for (const event of result.peer) {
    if (event.event === "call-result" && event.outcome === "confirmation") {
      problems.push(`the peer's ${event.action} succeeded`);
    }
  }
  for (const answer of result.answers) {
    if (answer.status < 400) problems.push(`the SDK answered ${answer.status}`);
  }
  if (result.sdk.length === 0 && result.answers.length === 0) {
    problems.push("nothing was exchanged");
  }
  return problems;
}

export const cells = [
  {
    id: "S-oca-16",
    of: "java",
    peer: "java-oca-ocpp16s-2.0",
    sdkRole: "station",
    run: stationCell,
    expect: noneSucceeded,
  },
  {
    id: "C-oca-16",
    of: "java",
    peer: "java-oca-ocpp16s-2.0",
    sdkRole: "csms",
    run: csmsCell,
    expect: noneSucceeded,
  },
  {
    id: "S-steve-16",
    of: "steve",
    peer: "steve-3.15.0",
    sdkRole: "station",
    run: steveCell,
    expect: allSucceeded,
  },
  {
    id: "S-steve-16-unknown",
    of: "steve",
    peer: "steve-3.15.0",
    sdkRole: "station",
    run: steveUnknownCell,
    expect: refusedAsUnknown,
  },
];

async function main(argv) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (existsSync(options.out)) {
    console.error(`${options.out} already exists`);
    return 2;
  }
  const evidence = join(options.out, "evidence");
  mkdirSync(evidence, { recursive: true });
  let failed = false;
  const chosen = cells.filter((cell) => cell.of === options.peer);
  const classpath = options.peer === "java" ? build() : undefined;
  for (const cell of chosen) {
    try {
      const { raw, ...result } = await within(cell.run(classpath), CELL_MS, cell.id);
      // The peer's bodies as received, for a diagnosis: never evidence.
      if (raw !== undefined) {
        writeFileSync(join(options.out, `${cell.id}.raw.txt`), raw.join("\n\n"));
        if (raw.length > 0) console.error(`${cell.id} received:\n${raw.join("\n\n")}`);
      }
      const record = normalise({
        cell: { id: cell.id, peer: cell.peer, sdkRole: cell.sdkRole },
        ...result,
      });
      writeFileSync(join(evidence, `${cell.id}.json`), `${JSON.stringify(record, null, 2)}\n`);
      const problems = cell.expect(result);
      if (problems.length > 0) throw new Error(problems.join("; "));
      console.log(`${cell.id}: recorded`);
    } catch (error) {
      failed = true;
      console.error(`${cell.id}: ${error.message}`);
    }
  }
  if (options.writeEvidence && !failed) {
    mkdirSync(committedEvidence, { recursive: true });
    for (const cell of chosen) {
      writeFileSync(
        join(committedEvidence, `${cell.id}.json`),
        readFileSync(join(evidence, `${cell.id}.json`)),
      );
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
  // The peers and servers are gone; nothing else may hold the process.
  process.exit();
}
