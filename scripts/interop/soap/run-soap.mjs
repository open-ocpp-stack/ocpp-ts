// Runs the SOAP transport of the built packages against the Java-OCA-OCPP
// 1.6S peers of scripts/interop/soap/java-oca (#31, lot 5) and writes the
// normalised evidence of each cell.
//
//   bun run build
//   node scripts/interop/soap/run-soap.mjs NEW_OUTPUT_DIRECTORY [--write-evidence] [--peer java|steve|cxf|simulator] [--wsdl-dir DIR] [--simulator-dir DIR]
//
// SteVe (scripts/interop/soap/steve/compose.yaml, up beforehand) is the
// reference CSMS: its cell asserts that every exchange succeeds. The cells of
// the peer named by `--peer` run, Java-OCA-OCPP's by default.
//
// The CXF station (scripts/interop/soap/java-cxf) is the positive external
// station for the SDK's CSMS: Apache CXF generates it from the pinned OCA 1.6
// WSDLs, which extract-wsdl.py writes after checking their digests (fetched
// from OCA, or read from `--wsdl-dir`). Its cell asserts every exchange the
// station and the CSMS are expected to complete, and the one refusal measured.
//
// The OCPP-S station of ocpp-cp-simulator (`--peer simulator`, a checkout at
// SIMULATOR_COMMIT given by `--simulator-dir`) is the external station of the
// SDK's 1.2 and 1.5 CSMS (#55): what the simulator's move to the SDK must not
// regress. Its evidence is in docs/interop/evidence/soap-simulator/, outside
// what CI compares, since CI does not run it.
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
const cxfPeer = join(root, "scripts", "interop", "soap", "java-cxf");
const committedEvidence = join(root, "docs", "interop", "evidence", "soap");
// Apart: CI does not run the simulator, and compares evidence/soap/ whole.
const simulatorEvidence = join(root, "docs", "interop", "evidence", "soap-simulator");
const usage =
  "Usage: node scripts/interop/soap/run-soap.mjs NEW_OUTPUT_DIRECTORY [--write-evidence] [--peer java|steve|cxf|simulator] [--wsdl-dir DIR] [--simulator-dir DIR]";
/** SteVe's OCPP-S endpoint, as compose.yaml publishes it. */
const STEVE_URL = "http://127.0.0.1:8180/steve/services/CentralSystemService";
// SteVe's REST API for CSMS-initiated operations (since 3.x), Basic auth.
const STEVE_OPERATIONS = "http://127.0.0.1:8180/steve/api/v1/operations";
// A fixture, not a secret: the API password of SteVe's admin, which the harness
// sets in steve-db, and its BCrypt hash (SteVe's encoder, cost 10).
const STEVE_API_USER = "admin";
const STEVE_API_PASSWORD = "interop-api";
const STEVE_API_HASH = "$2a$10$weXQvzhkTCn1ELRWs0UBi.vMDcBRpk/P8CeYZmxlbxOxyzabqZ4eC";
const steveCompose = join(root, "scripts", "interop", "soap", "steve", "compose.yaml");

// The built packages, by path: the SOAP package's import of the SDK resolves to
// the same files, so the classes are the same.
const sdk = (path) => import(join(root, "packages", "sdk", "dist", path));
const soap = (path) => import(join(root, "packages", "soap", "dist", path));

/** How long a CALL of either side waits for its answer. */
const CALL_MS = 5_000;
/** How long a cell may last before it is a failure. */
const CELL_MS = 60_000;

/** `{ out, writeEvidence, peer, wsdlDir?, simulatorDir? }`, or a TypeError on misuse. */
export function parseArguments(argv) {
  const positional = [];
  let writeEvidence = false;
  let peer;
  let wsdlDir;
  let simulatorDir;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--write-evidence") writeEvidence = true;
    else if (argument === "--peer" && peer === undefined) {
      peer = argv[(index += 1)];
      if (!["java", "steve", "cxf", "simulator"].includes(peer)) throw new TypeError(usage);
    } else if (argument === "--wsdl-dir" && wsdlDir === undefined) {
      wsdlDir = argv[(index += 1)];
      if (wsdlDir === undefined || wsdlDir.startsWith("--")) throw new TypeError(usage);
    } else if (argument === "--simulator-dir" && simulatorDir === undefined) {
      simulatorDir = argv[(index += 1)];
      if (simulatorDir === undefined || simulatorDir.startsWith("--")) throw new TypeError(usage);
    } else if (argument.startsWith("--")) throw new TypeError(usage);
    else positional.push(argument);
  }
  if (positional.length !== 1) throw new TypeError(usage);
  // The WSDLs are the CXF station's alone.
  if (wsdlDir !== undefined && peer !== "cxf") throw new TypeError(usage);
  // The simulator's checkout is its cells' alone, and they need it.
  if ((simulatorDir !== undefined) !== (peer === "simulator")) throw new TypeError(usage);
  return {
    out: positional[0],
    writeEvidence,
    peer: peer ?? "java",
    ...(wsdlDir !== undefined && { wsdlDir }),
    ...(simulatorDir !== undefined && { simulatorDir }),
  };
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
    .replace(/host\.docker\.internal:\d+/g, "host.docker.internal:<port>")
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

/** Closes a server and every connection it still holds, keep-alive ones included. */
const closeServer = (server) =>
  new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });

/**
 * The addressing of one exchange the SDK served: the request's action,
 * MessageID and To, the answer's action and RelatesTo.
 */
export function exchangeOf(request, answer) {
  const header = (body, name) =>
    new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>\\s*([^<]*?)\\s*</`).exec(body)?.[1];
  return {
    action: header(request, "Action"),
    messageId: header(request, "MessageID"),
    to: header(request, "To"),
    answerAction: header(answer, "Action"),
    relatesTo: header(answer, "RelatesTo"),
  };
}

/**
 * Serves `handle` (a SOAP transport's) on a Node HTTP server, and records each
 * answer, and, given `exchanges`, the addressing of each exchange.
 */
function serveSoap(handle, answers, host = "127.0.0.1", exchanges = undefined) {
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
    exchanges?.push(exchangeOf(Buffer.from(bytes).toString("utf8"), answer.body));
    response.writeHead(answer.status, answer.headers).end(answer.body);
  });
}

/** A failure of the harness or of a peer process, not of the OCPP exchange. */
export class HarnessError extends Error {}

const text = (value) => typeof value === "string" && value.length > 0;

/**
 * The events a peer of java-oca/ may write, one JSON object per line: the
 * contract between Events.java and this harness. Anything else is a harness
 * failure, so that a renamed member cannot pass unseen.
 */
export function isPeerEvent(event) {
  if (event === null || typeof event !== "object" || Array.isArray(event)) return false;
  const keys = Object.keys(event).sort().join(",");
  switch (event.event) {
    case "ready":
    case "done":
    case "session-lost":
      return keys === "event";
    case "session-opened":
      return keys === "event,identity" && text(event.identity);
    case "call-received":
      return keys === "action,event" && text(event.action);
    case "call-result":
      if (!text(event.action)) return false;
      if (event.outcome === "confirmation") {
        return keys === "action,confirmation,event,outcome" && text(event.confirmation);
      }
      if (event.outcome === "timeout") return keys === "action,event,outcome";
      if (event.outcome === "error")
        return keys === "action,error,event,outcome" && text(event.error);
      return false;
    default:
      return false;
  }
}

/** The last lines of a peer's stderr, for a harness failure. */
const tail = (stderr) => stderr.trim().split("\n").slice(-20).join("\n");

/**
 * Starts a peer class with `args`. The scope stops it, and waits for its exit,
 * whatever the cell does. `waitFor` resolves on the first event that matches,
 * and fails as a harness failure when the process exits first or the time is up.
 */
function runPeer(scope, classpath, main, args) {
  scope.open();
  const child = spawn("java", ["-cp", classpath, main, ...args], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const events = [];
  const watchers = new Set();
  let stderr = "";
  let exit;
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const exited = new Promise((resolve) => {
    child.on("error", (error) => {
      exit ??= { code: null, error: error.message };
      resolve(exit);
    });
    // "close", not "exit": every line of stdout has been read by then.
    child.on("close", (code, signal) => {
      exit ??= { code, signal };
      resolve(exit);
    });
  });
  const failure = (what) =>
    new HarnessError(`${main} ${what}${stderr.trim() ? `; stderr:\n${tail(stderr)}` : ""}`);
  createInterface({ input: child.stdout }).on("line", (line) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      event = undefined;
    }
    if (!isPeerEvent(event)) {
      for (const watcher of watchers)
        watcher.reject(failure(`wrote no event of the contract: ${line}`));
      watchers.clear();
      events.push({ invalid: line });
      return;
    }
    events.push(event);
    for (const watcher of watchers) {
      if (watcher.until(event)) {
        watchers.delete(watcher);
        watcher.resolve(event);
      }
    }
  });
  scope.defer(async () => {
    if (exit === undefined) child.kill();
    await exited;
  });
  const waitFor = (until, ms, what) =>
    new Promise((resolve, reject) => {
      const found = events.find((event) => !("invalid" in event) && until(event));
      if (found) return resolve(found);
      const watcher = { until, resolve, reject };
      watchers.add(watcher);
      const timer = setTimeout(() => {
        watchers.delete(watcher);
        reject(failure(`did not reach ${what} within ${ms} ms`));
      }, ms);
      timer.unref();
      void exited.then((done) => {
        if (!watchers.delete(watcher)) return;
        clearTimeout(timer);
        reject(failure(`exited (${JSON.stringify(done)}) before ${what}`));
      });
    });
  /** Throws unless the process is still running and kept to the contract. */
  const checkAlive = () => {
    if (exit !== undefined) throw failure(`exited during the cell (${JSON.stringify(exit)})`);
    const invalid = events.find((event) => "invalid" in event);
    if (invalid) throw failure(`wrote no event of the contract: ${invalid.invalid}`);
  };
  /** Waits for the exit, then throws unless it was 0 and kept to the contract. */
  const finished = async (ms) => {
    const timer = new Promise((_, reject) =>
      setTimeout(() => reject(failure(`did not exit within ${ms} ms`)), ms).unref(),
    );
    const done = await Promise.race([exited, timer]);
    if (done.code !== 0) throw failure(`exited ${JSON.stringify(done)}`);
    const invalid = events.find((event) => "invalid" in event);
    if (invalid) throw failure(`wrote no event of the contract: ${invalid.invalid}`);
  };
  return { events, waitFor, checkAlive, finished };
}

/**
 * What a cell holds: each deferred step runs, last first, once the cell ends.
 * Once closing, the scope acquires nothing more: `open()` throws, and a step
 * deferred late (by a cell that went on after its timeout) runs at once, and
 * `drained()` waits for it.
 */
export function createScope() {
  const steps = [];
  const late = [];
  let closing = false;
  return {
    open() {
      if (closing) throw new HarnessError("The cell went on after its scope closed");
    },
    defer(step) {
      if (closing)
        late.push(
          Promise.resolve()
            .then(step)
            .catch(() => {}),
        );
      else steps.push(step);
    },
    async close() {
      closing = true;
      const errors = [];
      for (const step of steps.reverse()) {
        try {
          await step();
        } catch (error) {
          errors.push(error);
        }
      }
      steps.length = 0;
      if (errors.length > 0) throw errors[0];
    },
    drained: () => Promise.all(late),
  };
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

/**
 * Builds the CXF station: the pinned 1.6 WSDLs written by extract-wsdl.py
 * (digests checked), then wsdl2java and the classes. Its classpath.
 */
function buildCxf(wsdlDir) {
  const wsdl = join(cxfPeer, "target", "wsdl");
  const extract = spawnSync(
    "python3",
    [
      "-B",
      join(root, "scripts", "interop", "soap", "extract-wsdl.py"),
      wsdl,
      ...(wsdlDir === undefined ? [] : ["--wsdl-dir", wsdlDir]),
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  if (extract.status !== 0) throw new Error("The pinned 1.6 WSDLs could not be written");
  const run = spawnSync(
    "mvn",
    [
      "-q",
      "-B",
      `-Dwsdl.dir=${wsdl}`,
      "package",
      "dependency:build-classpath",
      "-Dmdep.outputFile=target/classpath.txt",
    ],
    { cwd: cxfPeer, stdio: ["ignore", "inherit", "inherit"] },
  );
  if (run.status !== 0) throw new Error("The CXF station did not build");
  return [
    join(cxfPeer, "target", "cxf-ocpp16s-station-0.jar"),
    readFileSync(join(cxfPeer, "target", "classpath.txt"), "utf8").trim(),
  ].join(":");
}

const within = (promise, ms, what) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${what} took more than ${ms} ms`)), ms).unref(),
    ),
  ]);

/** What the SDK recorded of one CALL: its status, or how it failed. */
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
        // What a tolerance read that the protocol does not allow (#341).
        ...(result.error.details?.deviations && {
          deviations: result.error.details.deviations,
        }),
      };

/**
 * The SDK's station calling `csmsUrl`, its own service on `host`, advertised
 * as `advertised`: a BootNotification, a Heartbeat and a StatusNotification.
 */
async function station(
  scope,
  {
    csmsUrl,
    host,
    advertised,
    identity = "CP1",
    version = "1.6",
    prepare = undefined,
    after = undefined,
    soap: soapOptions = undefined,
  },
) {
  const { call } = await sdk("rpc/index.js");
  const { createSoapStation, defineSoapOffer } = await soap("transport.js");
  const answers = [];
  let created;
  scope.open();
  // Recorded only for a cell that prepares the station for callbacks.
  const exchanges = prepare === undefined ? undefined : [];
  const own = await serveSoap((request) => created.handle(request), answers, host, exchanges);
  const from = `http://${advertised}:${portOf(own)}/`;
  scope.defer(() => closeServer(own));
  scope.open();
  const sent = [];
  const received = [];
  const raw = [];
  created = createSoapStation({
    offers: [defineSoapOffer({ version })],
    identity,
    csmsUrl,
    from,
    allowInsecureHttp: true,
    authenticate: () => ({}),
    deadlines: { responseMs: CALL_MS },
    ...(soapOptions !== undefined && { soap: soapOptions }),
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
  scope.defer(() => created.close());
  if (prepare !== undefined) prepare(created.session);
  const sdkEvents = [];
  for (const [action, payload] of [
    ["BootNotification", { chargePointVendor: "ocpp-ts", chargePointModel: "interop" }],
    ["Heartbeat", {}],
    ["StatusNotification", { connectorId: 0, errorCode: "NoError", status: "Available" }],
  ]) {
    scope.open();
    sdkEvents.push(outcome(action, await call(created.session, action, payload)));
  }
  const done = { sdk: sdkEvents, sent, received, answers, raw };
  if (exchanges !== undefined) done.exchanges = exchanges;
  return after === undefined ? done : { ...done, ...(await after({ from })) };
}

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** S-oca-16: the SDK's station calls the Java-OCA-OCPP CSMS. */
async function stationCell(scope, classpath) {
  const port = await freePort();
  const peer = runPeer(scope, classpath, "interop.Csms", [String(port)]);
  await peer.waitFor((event) => event.event === "ready", 30_000, "ready");
  const result = await station(scope, {
    csmsUrl: `http://127.0.0.1:${port}/`,
    host: "127.0.0.1",
    advertised: "127.0.0.1",
  });
  // A CSMS that died, or never listened, would fail every CALL too: that is
  // no evidence about its wire.
  peer.checkAlive();
  return { ...result, peer: peer.events };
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
  if (run.status !== 0) throw new HarnessError(`${identity} could not be registered at SteVe`);
}

const atSteve = (scope, identity, extra = {}) =>
  station(scope, {
    csmsUrl: STEVE_URL,
    host: "0.0.0.0",
    advertised: "host.docker.internal",
    identity,
    ...extra,
  });

/** Runs one SQL statement in steve-db; its tab-separated rows, or a HarnessError. */
function steveSql(statement, what) {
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
      "-N",
      "-B",
      "-e",
      statement,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  if (run.status !== 0) throw new HarnessError(`${what} failed in steve-db`);
  return run.stdout.split("\n").filter((line) => line.length > 0);
}

/** Gives SteVe's admin the fixture API password, so that its REST API answers. */
function enableSteveApi() {
  steveSql(
    `UPDATE web_user SET api_password = '${STEVE_API_HASH}' WHERE username = '${STEVE_API_USER}'`,
    "Setting the API password",
  );
  const [count] = steveSql(
    `SELECT COUNT(*) FROM web_user WHERE username = '${STEVE_API_USER}' AND api_password = '${STEVE_API_HASH}'`,
    "Reading the API password",
  );
  if (count !== "1") throw new HarnessError(`SteVe has no web user ${STEVE_API_USER}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Waits until SteVe stored `from` as the endpoint of `identity`: it does so
 * after the BootNotification, on a task of its own
 * (MessageHeaderInterceptor), so a callback sent at once could target nothing.
 */
async function steveEndpoint(scope, identity, from) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    scope.open();
    const [row] = steveSql(
      `SELECT endpoint_address, ocpp_protocol FROM charge_box WHERE charge_box_id = '${identity}'`,
      "Reading the endpoint",
    );
    const [endpoint, protocol] = row?.split("\t") ?? [];
    if (endpoint === from) return protocol;
    await sleep(500);
  }
  throw new HarnessError(`SteVe never stored ${from} as the endpoint of ${identity}`);
}

/** One CSMS-initiated operation through SteVe's REST API, as SteVe reports it. */
async function steveOperation(scope, action, body) {
  scope.open();
  let response;
  try {
    response = await fetch(`${STEVE_OPERATIONS}/${action}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Basic ${Buffer.from(`${STEVE_API_USER}:${STEVE_API_PASSWORD}`).toString("base64")}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CELL_MS / 2),
    });
  } catch (error) {
    throw new HarnessError(`SteVe's ${action} operation could not be called: ${error.message}`);
  }
  const text = await response.text();
  // A refused API call says nothing about the station's wire.
  if (response.status !== 200) {
    throw new HarnessError(
      `SteVe answered its ${action} operation with HTTP ${response.status}: ${text}`,
    );
  }
  const { taskFinished, successResponses, errorResponses, exceptions } = JSON.parse(text);
  return { action, taskFinished, successResponses, errorResponses, exceptions };
}

/** The configuration the SDK's station reports in S-steve-16-callback. */
export const CALLBACK_CONFIGURATION = { key: "HeartbeatInterval", readonly: false, value: "300" };
/** The CALLERROR the SDK's station answers ClearCache with in S-steve-16-callback. */
export const CALLBACK_REFUSAL = ["InternalError", "Refused by the interop harness"];
/** The WS-Addressing action of a SOAP 1.2 Fault, which the SDK gives its Faults. */
const SOAP_FAULT_ACTION = "http://www.w3.org/2005/08/addressing/soap/fault";
/**
 * How SteVe 3.15.0 reports the station's Fault: as an exception of its CXF
 * client, whose message has the reason of the Fault, the code and its description
 * (#462), never as an OCPP error response.
 */
export const STEVE_FAULT_EXCEPTION = `org.apache.cxf.binding.soap.SoapFault: ${CALLBACK_REFUSAL.join(": ")}`;

/**
 * What SteVe calls a station back with first, by OCPP version: an operation
 * the station answers. OCPP 1.2 has no GetConfiguration, so its station is
 * asked to change the key the others report (#55).
 */
export const CALLBACKS = {
  1.6: {
    identity: "CP-CALLBACK",
    protocol: "ocpp1.6S",
    action: "GetConfiguration",
    rest: (identity) => ({
      chargeBoxIdList: [identity],
      confKeyList: [CALLBACK_CONFIGURATION.key],
    }),
  },
  1.5: {
    identity: "CP-15-CALLBACK",
    protocol: "ocpp1.5S",
    action: "GetConfiguration",
    rest: (identity) => ({
      chargeBoxIdList: [identity],
      confKeyList: [CALLBACK_CONFIGURATION.key],
    }),
  },
  1.2: {
    identity: "CP-12-CALLBACK",
    protocol: "ocpp1.2S",
    action: "ChangeConfiguration",
    rest: (identity) => ({
      chargeBoxIdList: [identity],
      keyType: "PREDEFINED",
      confKey: CALLBACK_CONFIGURATION.key,
      value: CALLBACK_CONFIGURATION.value,
    }),
  },
};

/**
 * S-steve-16-callback, S-steve-15-callback, S-steve-12-callback: SteVe calls
 * the SDK's station back, through its REST API, at the endpoint the station
 * advertised in its From: an operation the station answers (CALLBACKS), then
 * a ClearCache it refuses with a CALLERROR, which the SOAP binding carries as
 * a Fault.
 */
const steveCallbackCell =
  (version = "1.6") =>
  async (scope) => {
    const { callError, onCall } = await sdk("rpc/index.js");
    const { identity, action, rest } = CALLBACKS[version];
    registerAtSteve(identity);
    enableSteveApi();
    const handled = [];
    return atSteve(scope, identity, {
      version,
      prepare: (session) => {
        onCall(session, action, (payload) => {
          handled.push({ action, payload });
          return action === "GetConfiguration"
            ? { configurationKey: [CALLBACK_CONFIGURATION], unknownKey: [] }
            : { status: "Accepted" };
        });
        onCall(session, "ClearCache", (payload) => {
          handled.push({ action: "ClearCache", payload });
          return callError(...CALLBACK_REFUSAL);
        });
      },
      after: async ({ from }) => {
        const protocol = await steveEndpoint(scope, identity, from);
        const steve = [
          await steveOperation(scope, action, rest(identity)),
          await steveOperation(scope, "ClearCache", { chargeBoxIdList: [identity] }),
        ];
        return { endpoint: { from, protocol }, handled, steve };
      },
    });
  };

/** S-steve-16: the SDK's station, registered beforehand, calls SteVe. */
function steveCell(scope) {
  registerAtSteve("CP1");
  return atSteve(scope, "CP1");
}

/** S-steve-12, S-steve-15: S-steve-16 on a station of OCPP 1.2 or 1.5 (#55). */
const steveLegacyCell = (version) => (scope) => {
  const identity = `CP-${version.replace(".", "")}`;
  registerAtSteve(identity);
  return atSteve(scope, identity, { version });
};

/** S-steve-16-unknown: a station SteVe does not know calls it. */
function steveUnknownCell(scope) {
  return atSteve(scope, "CP-UNKNOWN");
}

/** S-steve-16-unknown-cxf: the same, with the opt-in reading of CXF Faults (#341). */
function steveUnknownCxfCell(scope) {
  return atSteve(scope, "CP-UNKNOWN-CXF", { soap: { cxfFaults: true } });
}

/** C-oca-16: the Java-OCA-OCPP station calls the SDK's CSMS. */
async function csmsCell(scope, classpath) {
  const { onCall, onEvent } = await sdk("rpc/index.js");
  const { createSoapCsms, defineSoapOffer } = await soap("transport.js");
  const answers = [];
  const events = [];
  const csms = createSoapCsms({
    offers: [defineSoapOffer()],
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
  scope.defer(() => csms.close());
  scope.open();
  const server = await serveSoap(csms.handle, answers);
  scope.defer(() => closeServer(server));
  const own = await freePort();
  const peer = runPeer(scope, classpath, "interop.Station", [
    `http://127.0.0.1:${portOf(server)}/`,
    `http://127.0.0.1:${own}`,
    String(CALL_MS),
  ]);
  // The station must run to its end: a crash or a hang is no evidence.
  await peer.finished(CELL_MS);
  if (peer.events.at(-1)?.event !== "done") {
    throw new HarnessError("interop.Station exited without its done event");
  }
  return { sdk: events, answers, peer: peer.events };
}

/**
 * C-cxf-16: the CXF station calls the SDK's CSMS, which then calls it back:
 * GetConfiguration and Reset, which it answers, and ClearCache, which it
 * refuses with an exception.
 */
async function cxfCsmsCell(scope, classpath) {
  const { call, onCall, onEvent } = await sdk("rpc/index.js");
  const { createSoapCsms, defineSoapOffer } = await soap("transport.js");
  const answers = [];
  const exchanges = [];
  const events = [];
  const callbacks = [];
  let session;
  const csms = createSoapCsms({
    offers: [defineSoapOffer()],
    authenticate: () => ({}),
    authorizeIdentity: (_, identity) => identity === CXF_IDENTITY,
    acceptCallback: (identity, url) => identity === CXF_IDENTITY && url === callbackUrl,
    allowInsecureHttp: true,
    deadlines: { responseMs: CALL_MS },
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      callbacks.push(exchangeOf(init.body, await response.clone().text()));
      return response;
    },
    onSession: (opened) => {
      session = opened;
      onCall(opened, "BootNotification", () => ({
        status: "Accepted",
        currentTime: new Date().toISOString(),
        interval: 300,
      }));
      onCall(opened, "Heartbeat", () => ({ currentTime: new Date().toISOString() }));
      onCall(opened, "StatusNotification", () => ({}));
    },
  });
  for (const type of ["logical-connection-opened", "logical-connection-closed"]) {
    onEvent(csms.endpoint, type, (event) => events.push({ event: type, identity: event.identity }));
  }
  scope.defer(() => csms.close());
  scope.open();
  const server = await serveSoap(csms.handle, answers, "127.0.0.1", exchanges);
  scope.defer(() => closeServer(server));
  const own = await freePort();
  const callbackUrl = `http://127.0.0.1:${own}/cp`;
  const peer = runPeer(scope, classpath, "interop.Station", [
    `http://127.0.0.1:${portOf(server)}/`,
    callbackUrl,
    CXF_IDENTITY,
    String(CXF_CALLBACKS.length),
    String(CELL_MS / 2),
  ]);
  await peer.waitFor(
    (event) => event.event === "call-result" && event.action === "StatusNotification",
    CELL_MS / 2,
    "its StatusNotification",
  );
  if (session === undefined) throw new HarnessError("The CSMS opened no session for the station");
  const sdkCalls = [];
  for (const [action, payload] of CXF_CALLBACKS) {
    scope.open();
    const result = await call(session, action, payload);
    sdkCalls.push({ ...outcome(action, result), ...(result.ok && { value: result.value }) });
  }
  // The station must run to its end: a crash or a hang is no evidence.
  await peer.finished(CELL_MS);
  if (peer.events.at(-1)?.event !== "done") {
    throw new HarnessError("interop.Station (CXF) exited without its done event");
  }
  return { sdk: events, answers, exchanges, sdkCalls, callbacks, peer: peer.events };
}

/**
 * The commit of shiv3/ocpp-cp-simulator the simulator cells measure: a
 * `--simulator-dir` checkout at another commit is refused, since its station
 * may have changed.
 */
export const SIMULATOR_COMMIT = "5d7e6fceb943c2b069d3cf526056416fd0aa63dd";
/** The identity of the simulator's station. */
const SIMULATOR_IDENTITY = "CP-SIM";

/** The JSON commands the cell gives the simulator's station, in order (its CP command table). */
export const SIMULATOR_COMMANDS = [
  { command: "authorize", params: { tagId: "TAG1" } },
  { command: "start_transaction", params: { connector: 1, tagId: "TAG1" } },
  { command: "send_meter_value", params: { connector: 1 } },
  { command: "heartbeat" },
  { command: "stop_transaction", params: { connector: 1 } },
];

/**
 * The CALLs of the SDK's CSMS to the simulator's station, in order, once each:
 * every CS-to-CP operation of the version but Reset, which reboots the
 * station, and those that need a fixture (a reservation, a local list).
 */
export const SIMULATOR_CALLBACKS = {
  1.2: [
    ["UnlockConnector", { connectorId: 1 }],
    ["ChangeConfiguration", { key: "HeartbeatInterval", value: "300" }],
    ["ClearCache", {}],
    ["ChangeAvailability", { connectorId: 1, type: "Operative" }],
    ["RemoteStopTransaction", { transactionId: 42 }],
  ],
  1.5: [
    ["UnlockConnector", { connectorId: 1 }],
    ["ChangeConfiguration", { key: "HeartbeatInterval", value: "300" }],
    ["GetConfiguration", { key: ["HeartbeatInterval"] }],
    ["ClearCache", {}],
    ["ChangeAvailability", { connectorId: 1, type: "Operative" }],
    ["RemoteStopTransaction", { transactionId: 42 }],
    ["GetLocalListVersion", {}],
    ["DataTransfer", { vendorId: "interop" }],
  ],
  1.6: [
    ["UnlockConnector", { connectorId: 1 }],
    ["ChangeConfiguration", { key: "HeartbeatInterval", value: "300" }],
    ["GetConfiguration", { key: ["HeartbeatInterval"] }],
    ["ClearCache", {}],
    ["ChangeAvailability", { connectorId: 1, type: "Operative" }],
    ["RemoteStopTransaction", { transactionId: 42 }],
    ["GetLocalListVersion", {}],
    ["DataTransfer", { vendorId: "interop" }],
    ["TriggerMessage", { requestedMessage: "Heartbeat" }],
    ["ClearChargingProfile", {}],
    ["GetCompositeSchedule", { connectorId: 1, duration: 60 }],
  ],
};

/**
 * The packages a `--simulator-dir` install may leave out of its `bun.lock`:
 * the simulator's trace viewer, from GitHub Packages, which needs a
 * `read:packages` token and which the station does not load.
 */
export const SIMULATOR_UNINSTALLED = ["@open-ocpp-trace/"];

/**
 * How an installed `node_modules` departs from the `bun.lock` it was installed
 * from, one line each: a package at another version, or missing. The packages
 * read are those a workspace reaches, through dependencies of every kind,
 * without passing through `SIMULATOR_UNINSTALLED`; of those, a package bundled
 * in its parent's tarball (whose version the lock does not decide) is not
 * read, nor one missing and gated by `os` or `cpu`, which is another
 * platform's. `versionAt(path)` is the version of the `package.json` at that
 * path under the checkout, or undefined.
 */
export function installDrift(lock, versionAt) {
  const { workspaces, packages } = JSON.parse(lock.replace(/,(\s*[}\]])/g, "$1"));
  const kinds = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
  const namesOf = (declared) => kinds.flatMap((kind) => Object.keys(declared?.[kind] ?? {}));
  // bun's key for `name` seen from `parent`: the nearest nesting that has it.
  const keyOf = (parent, name) => {
    for (let scope = parent; scope !== ""; scope = scope.replace(/\/?(@[^/]+\/)?[^/]+$/, "")) {
      if (packages[`${scope}/${name}`] !== undefined) return `${scope}/${name}`;
    }
    return packages[name] === undefined ? undefined : name;
  };
  const reached = new Set();
  const visit = (parent, name) => {
    if (SIMULATOR_UNINSTALLED.some((prefix) => name.startsWith(prefix))) return;
    const key = keyOf(parent, name);
    if (key === undefined || reached.has(key)) return;
    reached.add(key);
    for (const next of namesOf(packages[key][2])) visit(key, next);
  };
  for (const workspace of Object.values(workspaces)) {
    for (const name of namesOf(workspace)) visit("", name);
  }
  const drift = [];
  for (const key of [...reached].sort()) {
    const [spec, , meta = {}] = packages[key];
    const version = spec.slice(spec.lastIndexOf("@") + 1);
    if (version.startsWith("workspace:") || meta.bundled === true) continue;
    const segments = key.match(/(@[^/]+\/)?[^/]+/g);
    const installed = versionAt(`node_modules/${segments.join("/node_modules/")}/package.json`);
    if (installed === undefined) {
      if (meta.os === undefined && meta.cpu === undefined) drift.push(`${key} missing`);
    } else if (installed !== version) {
      drift.push(`${key} ${installed}, locked ${version}`);
    }
  }
  return drift;
}

/**
 * The checkout of the simulator, refused unless it is at SIMULATOR_COMMIT,
 * clean, installed as its `bun.lock` says, and run by the Bun its
 * `.tool-versions` names.
 */
function simulatorCheckout(dir) {
  const git = (...args) => {
    const ran = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
    if (ran.status !== 0)
      throw new HarnessError(`git ${args[0]} failed in ${dir}: ${ran.stderr.trim()}`);
    return ran.stdout.trim();
  };
  const head = git("rev-parse", "HEAD");
  if (head !== SIMULATOR_COMMIT) {
    throw new HarnessError(`${dir} is at ${head}, not ${SIMULATOR_COMMIT}`);
  }
  if (git("status", "--porcelain", "--untracked-files=no") !== "") {
    throw new HarnessError(`${dir} has local changes`);
  }
  if (!existsSync(join(dir, "node_modules"))) {
    throw new HarnessError(`${dir} has no node_modules: run bun install there first`);
  }
  const drift = installDrift(readFileSync(join(dir, "bun.lock"), "utf8"), (path) => {
    const file = join(dir, path);
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).version : undefined;
  });
  if (drift.length > 0) {
    throw new HarnessError(
      `${dir}'s node_modules is not its bun.lock: ${drift.slice(0, 5).join("; ")}`,
    );
  }
  const pinned = /^bun\s+(\S+)$/m.exec(readFileSync(join(dir, ".tool-versions"), "utf8"))?.[1];
  const bun = spawnSync("bun", ["--version"], { encoding: "utf8" });
  if (bun.status !== 0) throw new HarnessError("bun is not on the PATH");
  if (bun.stdout.trim() !== pinned) {
    throw new HarnessError(
      `bun is ${bun.stdout.trim()}, and ${dir}'s .tool-versions pins ${pinned}`,
    );
  }
}

/**
 * The simulator's CLI in daemon mode, one SOAP station of `version`. Its
 * `[ERROR]` lines are kept, without their time; the scope stops it.
 */
function runSimulator(scope, dir, version, csmsUrl, port) {
  scope.open();
  const child = spawn(
    "bun",
    [
      "apps/cli/src/main.ts",
      "--http-port",
      String(port),
      "--cp-id",
      SIMULATOR_IDENTITY,
      "--ocpp-version",
      version === "1.6" ? "OCPP-1.6S" : `OCPP-${version}`,
      "--ws-url",
      csmsUrl,
      "--soap-callback-url",
      `http://127.0.0.1:${port}/ocpp/soap/${SIMULATOR_IDENTITY}/ChargePointService`,
    ],
    { cwd: dir, stdio: ["ignore", "pipe", "pipe"] },
  );
  const errors = [];
  let output = "";
  let exit;
  const exited = new Promise((resolve) => {
    child.on("error", (error) => resolve((exit ??= { code: null, error: error.message })));
    child.on("close", (code, signal) => resolve((exit ??= { code, signal })));
  });
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on("line", (line) => {
      output += `${line}\n`;
      const error = /^\[[^\]]+\] \[ERROR\] (.*)$/.exec(line);
      if (error) errors.push(error[1]);
    });
  }
  scope.defer(async () => {
    if (exit === undefined) child.kill();
    await exited;
  });
  /** Its answer to one JSON command, through the CLI's client mode. */
  const send = (command) => {
    scope.open();
    if (exit !== undefined) {
      throw new HarnessError(`The simulator exited (${JSON.stringify(exit)}):\n${tail(output)}`);
    }
    const sent = spawnSync(
      "bun",
      [
        "apps/cli/src/main.ts",
        "--cp-id",
        SIMULATOR_IDENTITY,
        "--http-url",
        `http://127.0.0.1:${port}`,
        "--send",
        JSON.stringify(command),
      ],
      { cwd: dir, encoding: "utf8", timeout: CELL_MS / 4 },
    );
    const answer = sent.stdout
      .trim()
      .split("\n")
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return undefined;
        }
      })
      .find((value) => value !== undefined && "ok" in value);
    if (answer?.ok !== true) {
      throw new HarnessError(
        `The simulator refused ${JSON.stringify(command)}: ${sent.stdout}${sent.stderr}`,
      );
    }
    return answer;
  };
  return { errors, send, output: () => output };
}

/** Resolves once `ready()` holds, polling; a harness failure past `ms`. */
async function until(ready, ms, what) {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > deadline) throw new HarnessError(`Timed out waiting for ${what}`);
    await sleep(50);
  }
}

/**
 * C-sim-12, C-sim-15 and C-sim-16: the simulator's OCPP-S station, its CLI as it runs,
 * calls the SDK's CSMS of `version`: its boot, then the transaction of
 * SIMULATOR_COMMANDS. The CSMS then calls it back with each of
 * SIMULATOR_CALLBACKS. What the SDK's CSMS received, how it answered, and the
 * simulator's own errors are the evidence.
 */
const simulatorCell =
  (version) =>
  async (scope, _classpath, { simulatorDir }) => {
    simulatorCheckout(simulatorDir);
    const { call, onCall, onEvent } = await sdk("rpc/index.js");
    const { createSoapCsms, defineSoapOffer } = await soap("transport.js");
    const answers = [];
    const exchanges = [];
    const received = [];
    const refused = [];
    const callbacks = [];
    let session;
    const now = () => new Date().toISOString();
    const csms = createSoapCsms({
      offers: [defineSoapOffer({ version })],
      authenticate: () => ({}),
      authorizeIdentity: (_, identity) => identity === SIMULATOR_IDENTITY,
      acceptCallback: (identity, url) => identity === SIMULATOR_IDENTITY && url === callbackUrl,
      allowInsecureHttp: true,
      deadlines: { responseMs: CALL_MS },
      fetch: async (url, init) => {
        const response = await fetch(url, init);
        callbacks.push(exchangeOf(init.body, await response.clone().text()));
        return response;
      },
      onSession: (opened) => {
        session = opened;
        const answer = (action, response) =>
          onCall(opened, action, () => {
            received.push(action);
            return typeof response === "function" ? response() : response;
          });
        // 1.6 renamed heartbeatInterval to interval.
        answer("BootNotification", () => ({
          status: "Accepted",
          currentTime: now(),
          ...(version === "1.6" ? { interval: 300 } : { heartbeatInterval: 300 }),
        }));
        answer("Heartbeat", () => ({ currentTime: now() }));
        answer("StatusNotification", {});
        answer("Authorize", { idTagInfo: { status: "Accepted" } });
        answer("StartTransaction", { transactionId: 42, idTagInfo: { status: "Accepted" } });
        answer("MeterValues", {});
        answer("StopTransaction", {});
      },
    });
    onEvent(csms.endpoint, "invalid-payload", (event) =>
      refused.push({ action: event.action, code: event.failure?.code }),
    );
    scope.defer(() => csms.close());
    scope.open();
    const server = await serveSoap(csms.handle, answers, "127.0.0.1", exchanges);
    scope.defer(() => closeServer(server));
    const port = await freePort();
    const callbackUrl = `http://127.0.0.1:${port}/ocpp/soap/${SIMULATOR_IDENTITY}/ChargePointService`;
    const simulator = runSimulator(
      scope,
      simulatorDir,
      version,
      `http://127.0.0.1:${portOf(server)}/CentralSystemService`,
      port,
    );
    await until(() => exchanges.length > 0, CELL_MS / 2, "the simulator's BootNotification");
    // Its boot settles: answered, then its StatusNotifications, or refused.
    let settled = -1;
    await until(
      () => {
        const quiet = exchanges.length === settled;
        settled = exchanges.length;
        return quiet;
      },
      CELL_MS / 2,
      "the simulator's boot to settle",
    );
    // Polled every 50 ms: a quiet period of one poll is too short for the CLI.
    await sleep(2_000);
    for (const command of SIMULATOR_COMMANDS) {
      const before = exchanges.length;
      simulator.send(command);
      await sleep(1_000);
      if (exchanges.length === before) await sleep(1_000);
    }
    if (session === undefined)
      throw new HarnessError("The CSMS opened no session for the simulator");
    const sdkCalls = [];
    for (const [action, payload] of SIMULATOR_CALLBACKS[version]) {
      scope.open();
      sdkCalls.push(outcome(action, await call(session, action, payload)));
    }
    // The Heartbeat that TriggerMessage asks for comes after its answer. Its
    // handler runs before serveSoap records the answer, so the wait is on the
    // recorded exchange, not on `received`.
    if (version === "1.6") {
      await until(
        () => exchanges.filter(({ action }) => action === "/Heartbeat").length > 1,
        CELL_MS / 2,
        "the triggered Heartbeat",
      );
    }
    return {
      answers,
      exchanges,
      received,
      refused,
      sdkCalls,
      callbacks,
      simulator: simulator.errors,
    };
  };

/** The identity of the CXF station. */
const CXF_IDENTITY = "CP-CXF";
/** The CALLs of the SDK's CSMS to the CXF station, in order, once each. */
export const CXF_CALLBACKS = [
  ["GetConfiguration", {}],
  ["Reset", { type: "Soft" }],
  ["ClearCache", {}],
];
/** What the CXF station answers GetConfiguration. */
const CXF_CONFIGURATION = { key: "HeartbeatInterval", readonly: false, value: "300" };

/** The CALLs of the SDK's station in every station cell, in order, once each. */
export const STATION_ACTIONS = ["BootNotification", "Heartbeat", "StatusNotification"];
/** The CALLs of the Java station, in order, once each. */
export const PEER_STATION_ACTIONS = ["BootNotification", "Heartbeat"];

/** A problem unless `actions` are `expected`, in order, each once. */
function sameActions(what, actions, expected) {
  return actions.join(",") === expected.join(",")
    ? []
    : [`${what} were [${actions.join(", ")}], not [${expected.join(", ")}]`];
}

const describe = (outcome) =>
  [
    outcome.kind,
    outcome.code,
    outcome.subcodes?.join("/"),
    outcome.deviations && `deviations ${outcome.deviations.join(",")}`,
    outcome.message,
  ]
    .filter((part) => part !== undefined)
    .join(" ");

/** S-steve-16: every CALL answered, the boot Accepted. */
export function steveAccepted(result) {
  const problems = sameActions(
    "the SDK's CALLs",
    result.sdk.map(({ action }) => action),
    STATION_ACTIONS,
  );
  for (const outcome of result.sdk) {
    if (!outcome.ok) problems.push(`${outcome.action} failed: ${describe(outcome)}`);
  }
  const boot = result.sdk[0];
  if (boot?.ok && boot.status !== "Accepted") problems.push(`the boot was ${boot.status}`);
  return problems;
}

/**
 * The action SteVe 3.15.0 answers the station's `action` with, measured, on
 * OCPP 1.2 and 1.5: on 1.2 the "/" form CXF derives without a WSDL, which the
 * SDK reads as the alternative of that response (#55); on 1.5 the WSDL's.
 */
export const steveLegacyAnswerAction = (version, action) =>
  version === "1.2"
    ? `urn://Ocpp/Cs/2010/08/CentralSystemService/${action}Response`
    : `/${action}Response`;

/**
 * S-steve-12, S-steve-15: S-steve-16's expectation, and every CALL answered
 * over HTTP 200 with the action SteVe was measured to answer it with.
 */
export const steveLegacyAccepted = (version) => (result) => {
  const problems = steveAccepted(result);
  const actions = (result.received ?? []).map((received) => received.wsaAction);
  const expected = STATION_ACTIONS.map((action) => steveLegacyAnswerAction(version, action));
  if (JSON.stringify(actions) !== JSON.stringify(expected)) {
    problems.push(`SteVe answered with the actions ${JSON.stringify(actions)}`);
  }
  for (const received of result.received ?? []) {
    if (received.status !== 200) problems.push(`SteVe answered over HTTP ${received.status}`);
  }
  return problems;
};

/** Whether SteVe read back exactly CALLBACK_CONFIGURATION, whatever its key order. */
const sameConfiguration = (keys) =>
  Array.isArray(keys) &&
  keys.length === 1 &&
  Object.keys(keys[0]).length === Object.keys(CALLBACK_CONFIGURATION).length &&
  Object.entries(CALLBACK_CONFIGURATION).every(([name, value]) => keys[0][name] === value);

/** The SteVe report of `action` for `identity`: its entries, by kind. */
const reportOf = (result, action) => result.steve?.find((report) => report.action === action);

/**
 * The action the SDK's station answers SteVe's callback `action` with: the
 * WSDL's on 1.5 and 1.6, the canonical WS-Addressing default on 1.2, whose
 * WSDL names none for an output (#55).
 */
const callbackAnswerAction = (version, action) =>
  version === "1.2"
    ? `urn://Ocpp/Cp/2010/08/:ChargePointService:${action}Response`
    : `/${action}Response`;

/**
 * S-steve-16-callback, and S-steve-15/12-callback on OCPP 1.5/1.2: the
 * station's CALLs as in S-steve-16; then SteVe's first callback (CALLBACKS)
 * reached the station's endpoint, was handled once with the payload asked,
 * and SteVe read the answer back -- the configuration of GetConfiguration,
 * Accepted for ChangeConfiguration; its ClearCache was refused by the
 * handler, and SteVe did not read that refusal as a success. Every exchange
 * correlated: the answer relates to the request's MessageID, carries the
 * action of its version, and the request is addressed to the advertised From.
 * The refusal is a Receiver Fault on HTTP 500 with the WS-A Fault action,
 * which SteVe reports as the exception it measured. SteVe gave one report per
 * operation, in order, and stored the station under the SOAP protocol of its
 * version.
 */
export const steveCallbackOf =
  (version = "1.6") =>
  (result) => {
    const problems = (version === "1.6" ? steveAccepted : steveLegacyAccepted(version))(result);
    const { identity, protocol, action } = CALLBACKS[version];
    if (result.endpoint?.protocol !== protocol) {
      problems.push(`SteVe stored the protocol ${result.endpoint?.protocol}`);
    }
    problems.push(
      ...sameActions(
        "the callbacks handled",
        (result.handled ?? []).map((handled) => handled.action),
        [action, "ClearCache"],
      ),
    );
    const asked = result.handled?.[0]?.payload;
    const expected =
      action === "GetConfiguration"
        ? { key: [CALLBACK_CONFIGURATION.key] }
        : { key: CALLBACK_CONFIGURATION.key, value: CALLBACK_CONFIGURATION.value };
    if (JSON.stringify(asked) !== JSON.stringify(expected)) {
      problems.push(`${action} asked for ${JSON.stringify(asked)}`);
    }
    const exchanges = result.exchanges ?? [];
    problems.push(
      ...sameActions(
        "the callback requests",
        exchanges.map((exchange) => exchange.action),
        [`/${action}`, "/ClearCache"],
      ),
    );
    for (const exchange of exchanges) {
      if (!text(exchange.messageId) || exchange.relatesTo !== exchange.messageId) {
        problems.push(
          `the answer to ${exchange.action} relates to ${exchange.relatesTo}, not ${exchange.messageId}`,
        );
      }
      const answerAction =
        exchange.action === "/ClearCache"
          ? SOAP_FAULT_ACTION
          : callbackAnswerAction(version, exchange.action?.slice(1));
      if (exchange.answerAction !== answerAction) {
        problems.push(`${exchange.action} was answered with the action ${exchange.answerAction}`);
      }
      if (exchange.to !== result.endpoint?.from) {
        problems.push(
          `${exchange.action} was addressed to ${exchange.to}, not ${result.endpoint?.from}`,
        );
      }
    }
    const [ok, refused] = result.answers ?? [];
    if (result.answers?.length !== 2) {
      problems.push(`the station answered ${result.answers?.length} callbacks, not 2`);
    } else {
      if (ok.status !== 200 || ok.fault !== undefined) {
        problems.push(`${action} was answered ${JSON.stringify(ok)}`);
      }
      if (refused.status !== 500 || refused.fault?.code !== "Receiver") {
        problems.push(`ClearCache was answered ${JSON.stringify(refused)}`);
      }
    }
    // One report per operation called, in order: an extra report of the same
    // operation must not hide behind the first one reportOf finds.
    problems.push(
      ...sameActions(
        "SteVe's reports",
        (result.steve ?? []).map((report) => report.action),
        [action, "ClearCache"],
      ),
    );
    const first = reportOf(result, action);
    const read = first?.successResponses ?? [];
    const readBack =
      action === "GetConfiguration"
        ? sameConfiguration(read[0]?.response?.configurationKeys)
        : read[0]?.response === "Accepted";
    if (
      !first?.taskFinished ||
      read.length !== 1 ||
      read[0].chargeBoxId !== identity ||
      !readBack ||
      first.errorResponses?.length !== 0 ||
      first.exceptions?.length !== 0
    ) {
      problems.push(`SteVe reported ${action} as ${JSON.stringify(first)}`);
    }
    const clear = reportOf(result, "ClearCache");
    if (
      !clear?.taskFinished ||
      clear.successResponses?.length !== 0 ||
      clear.errorResponses?.length !== 0 ||
      clear.exceptions?.length !== 1 ||
      clear.exceptions[0].chargeBoxId !== identity ||
      clear.exceptions[0].exceptionMessage !== STEVE_FAULT_EXCEPTION
    ) {
      problems.push(`SteVe reported ClearCache as ${JSON.stringify(clear)}`);
    }
    return problems;
  };

/** S-steve-16-callback. */
export const steveCallback = steveCallbackOf("1.6");
/** S-steve-15-callback. */
export const steveCallback15 = steveCallbackOf("1.5");
/** S-steve-12-callback. */
export const steveCallback12 = steveCallbackOf("1.2");
/** S-steve-15. */
export const steveAccepted15 = steveLegacyAccepted("1.5");
/** S-steve-12. */
export const steveAccepted12 = steveLegacyAccepted("1.2");

/** What `cxfFaults` tolerates in SteVe's Fault: CXF's action and Sender on 500. */
export const STEVE_FAULT_DEVIATIONS = ["cxf-fault-action", "sender-on-500"];

/**
 * How the SDK ends a CALL of a station SteVe does not know. By default, as
 * `invalid-response` with `action-mismatch`, since CXF gives SteVe's Fault its
 * own default action; with `cxfFaults`, as that Sender/SecurityError Fault,
 * naming exactly the two deviations it tolerated (#341). Anything else, a
 * network failure included, is not this refusal.
 */
export function isUnknownStationRefusal(outcome, { cxfFaults = false } = {}) {
  if (outcome.ok) return false;
  if (cxfFaults) {
    return (
      outcome.kind === "remote" &&
      outcome.code === "Sender" &&
      outcome.subcodes?.join(",") === "SecurityError" &&
      outcome.deviations?.join(",") === STEVE_FAULT_DEVIATIONS.join(",")
    );
  }
  return (
    outcome.kind === "invalid-response" &&
    outcome.message === "The response was refused: action-mismatch"
  );
}

/** S-steve-16-unknown(-cxf): the boot Rejected, every later CALL refused by SteVe. */
const steveUnknownOf = (cxfFaults) => (result) => {
  const problems = sameActions(
    "the SDK's CALLs",
    result.sdk.map(({ action }) => action),
    STATION_ACTIONS,
  );
  const [boot, ...rest] = result.sdk;
  if (boot !== undefined && !(boot.ok && boot.status === "Rejected")) {
    problems.push(`the boot was not Rejected: ${boot.ok ? boot.status : describe(boot)}`);
  }
  for (const outcome of rest) {
    if (outcome.ok) problems.push(`${outcome.action} succeeded`);
    else if (!isUnknownStationRefusal(outcome, { cxfFaults })) {
      problems.push(`${outcome.action} failed otherwise: ${describe(outcome)}`);
    }
  }
  return problems;
};

/** S-steve-16-unknown: SteVe's Faults refused, as the SDK does by default. */
export const steveUnknown = steveUnknownOf(false);
/** S-steve-16-unknown-cxf: SteVe's Faults read, each naming its deviations. */
export const steveUnknownCxf = steveUnknownOf(true);

/**
 * S-oca-16: the Java CSMS opened the station's session, then answered none of
 * its CALLs, each lost to its deadline (it drops a To it does not expect).
 */
export function ocaStation(result) {
  const problems = sameActions(
    "the SDK's CALLs",
    result.sdk.map(({ action }) => action),
    STATION_ACTIONS,
  );
  for (const outcome of result.sdk) {
    if (outcome.ok) problems.push(`${outcome.action} succeeded`);
    else if (outcome.kind !== "outcome-unknown") {
      problems.push(`${outcome.action} failed otherwise: ${describe(outcome)}`);
    }
  }
  if (!result.peer.some((event) => event.event === "session-opened" && event.identity === "CP1")) {
    problems.push("the CSMS opened no session for CP1");
  }
  for (const event of result.peer) {
    if (event.event === "call-received" || event.event === "call-result") {
      problems.push(`the CSMS reported ${event.event} ${event.action}`);
    }
  }
  if (result.answers.length > 0) problems.push("the CSMS called the station");
  return problems;
}

/**
 * C-oca-16: the SDK's CSMS refused each request of the Java station as
 * Sender/ActionNotSupported, opened no session, and the station got no
 * confirmation.
 */
export function ocaCsms(result) {
  const results = result.peer.filter((event) => event.event === "call-result");
  const problems = sameActions(
    "the station's CALLs",
    results.map(({ action }) => action),
    PEER_STATION_ACTIONS,
  );
  for (const event of results) {
    if (event.outcome === "confirmation")
      problems.push(`the station's ${event.action} was confirmed`);
  }
  if (result.peer.at(-1)?.event !== "done") problems.push("the station did not report done");
  if (result.peer.some((event) => event.event === "call-received")) {
    problems.push("the SDK's CSMS called the station");
  }
  if (result.answers.length !== PEER_STATION_ACTIONS.length) {
    problems.push(
      `the SDK answered ${result.answers.length} requests, not ${PEER_STATION_ACTIONS.length}`,
    );
  }
  for (const answer of result.answers) {
    if (
      answer.status !== 400 ||
      answer.fault?.code !== "Sender" ||
      answer.fault?.subcode !== "ActionNotSupported"
    ) {
      problems.push(`the SDK answered ${JSON.stringify(answer)}`);
    }
  }
  if (result.sdk.length > 0) problems.push("the SDK's CSMS opened a session");
  return problems;
}

/**
 * C-cxf-16: the station's three CALLs confirmed (the boot Accepted), each
 * answered 200; one session; GetConfiguration and Reset answered as the
 * station answers them; ClearCache's CXF Fault refused, as the SDK refuses a
 * Fault with an action OCPP-S does not define; every callback answered on its
 * request's MessageID.
 */
export function cxfCsms(result) {
  const results = result.peer.filter((event) => event.event === "call-result");
  const problems = sameActions(
    "the station's CALLs",
    results.map(({ action }) => action),
    STATION_ACTIONS,
  );
  const confirmations = {
    BootNotification: "Accepted",
    Heartbeat: "HeartbeatResponse",
    StatusNotification: "StatusNotificationResponse",
  };
  for (const event of results) {
    if (event.outcome !== "confirmation" || event.confirmation !== confirmations[event.action]) {
      problems.push(`the station's ${event.action} ended ${JSON.stringify(event)}`);
    }
  }
  problems.push(
    ...sameActions(
      "the station's requests received",
      result.peer.filter((event) => event.event === "call-received").map(({ action }) => action),
      CXF_CALLBACKS.map(([action]) => action),
    ),
  );
  if (result.peer.at(-1)?.event !== "done") problems.push("the station did not report done");
  if (
    result.answers.length !== STATION_ACTIONS.length ||
    result.answers.some((answer) => answer.status !== 200 || answer.fault !== undefined)
  ) {
    problems.push(`the SDK answered ${JSON.stringify(result.answers)}`);
  }
  if (
    JSON.stringify(result.sdk) !==
    JSON.stringify([{ event: "logical-connection-opened", identity: CXF_IDENTITY }])
  ) {
    problems.push(`the CSMS's sessions were ${JSON.stringify(result.sdk)}`);
  }
  problems.push(
    ...sameActions(
      "the SDK's CALLs",
      result.sdkCalls.map(({ action }) => action),
      CXF_CALLBACKS.map(([action]) => action),
    ),
  );
  const [configuration, reset, clear] = result.sdkCalls;
  const keys = configuration?.value?.configurationKey;
  if (
    !configuration?.ok ||
    keys?.length !== 1 ||
    Object.keys(keys[0]).sort().join(",") !== "key,readonly,value" ||
    keys[0].key !== CXF_CONFIGURATION.key ||
    keys[0].readonly !== CXF_CONFIGURATION.readonly ||
    keys[0].value !== CXF_CONFIGURATION.value
  ) {
    problems.push(`GetConfiguration ended ${JSON.stringify(configuration)}`);
  }
  if (!reset?.ok || reset.status !== "Accepted") {
    problems.push(`Reset ended ${JSON.stringify(reset)}`);
  }
  if (
    clear === undefined ||
    clear.ok ||
    clear.kind !== "invalid-response" ||
    clear.message !== "The response was refused: action-mismatch"
  ) {
    problems.push(`ClearCache ended ${JSON.stringify(clear)}`);
  }
  problems.push(
    ...sameActions(
      "the callbacks sent",
      result.callbacks.map(({ action }) => action),
      CXF_CALLBACKS.map(([action]) => `/${action}`),
    ),
  );
  problems.push(
    ...sameActions(
      "the station's requests answered",
      result.exchanges.map(({ action }) => action),
      STATION_ACTIONS.map((action) => `/${action}`),
    ),
  );
  for (const [who, exchanges] of [
    ["the station", result.callbacks],
    ["the CSMS", result.exchanges],
  ]) {
    for (const exchange of exchanges) {
      if (exchange.messageId === undefined || exchange.relatesTo !== exchange.messageId) {
        problems.push(`${who} answered ${exchange.action} on ${exchange.relatesTo}`);
      }
    }
  }
  for (const exchange of result.exchanges) {
    if (exchange.answerAction !== `${exchange.action}Response`) {
      problems.push(`the CSMS answered ${exchange.action} with ${exchange.answerAction}`);
    }
  }
  return problems;
}

/**
 * The requests the SDK's CSMS handles from the simulator's 1.5 station, in
 * order: its boot and the StatusNotifications of its connectors, then
 * SIMULATOR_COMMANDS. Authorize twice: once for the command, once more by
 * start_transaction, the simulator's own choice.
 */
export const SIMULATOR_RECEIVED_15 = [
  "BootNotification",
  "StatusNotification",
  "StatusNotification",
  "StatusNotification",
  "Authorize",
  "Authorize",
  "StartTransaction",
  "StatusNotification",
  "MeterValues",
  "Heartbeat",
  "StopTransaction",
  "StatusNotification",
  "StatusNotification",
  "StatusNotification",
];

/**
 * What the SDK's CSMS gets back from the simulator's 1.5 station for each
 * SIMULATOR_CALLBACKS: an answer and its status, or the refusal measured. Its
 * UnlockConnector answer is `Unlocked`, a 1.6 status that 1.5 does not have.
 */
export const SIMULATOR_OUTCOMES_15 = [
  {
    action: "UnlockConnector",
    ok: false,
    kind: "invalid-response",
    message: "CALLRESULT payload is invalid: PropertyConstraintViolation",
  },
  { action: "ChangeConfiguration", ok: true, status: "Accepted" },
  { action: "GetConfiguration", ok: true },
  { action: "ClearCache", ok: true, status: "Accepted" },
  { action: "ChangeAvailability", ok: true, status: "Accepted" },
  { action: "RemoteStopTransaction", ok: true, status: "Rejected" },
  { action: "GetLocalListVersion", ok: true },
  { action: "DataTransfer", ok: true, status: "UnknownVendorId" },
];

/**
 * The requests the SDK's CSMS handled from the simulator's 1.6 station: those of
 * 1.5, then the Heartbeat that the CSMS's TriggerMessage asked for.
 */
export const SIMULATOR_RECEIVED_16 = [...SIMULATOR_RECEIVED_15, "Heartbeat"];

/**
 * What the SDK's CSMS gets back from the simulator's 1.6 station for each
 * SIMULATOR_CALLBACKS: every answer accepted but GetCompositeSchedule's, whose
 * `chargingSchedule` has no `chargingSchedulePeriod`, which the 1.6 WSDL
 * requires at least once.
 */
export const SIMULATOR_OUTCOMES_16 = [
  { action: "UnlockConnector", ok: true, status: "Unlocked" },
  { action: "ChangeConfiguration", ok: true, status: "Accepted" },
  { action: "GetConfiguration", ok: true },
  { action: "ClearCache", ok: true, status: "Accepted" },
  { action: "ChangeAvailability", ok: true, status: "Accepted" },
  { action: "RemoteStopTransaction", ok: true, status: "Rejected" },
  { action: "GetLocalListVersion", ok: true },
  { action: "DataTransfer", ok: true, status: "UnknownVendorId" },
  { action: "TriggerMessage", ok: true, status: "Accepted" },
  { action: "ClearChargingProfile", ok: true, status: "Unknown" },
  {
    action: "GetCompositeSchedule",
    ok: false,
    kind: "invalid-response",
    message: "The response was refused: invalid-body",
  },
];

/** What the simulator logs when it refuses the SDK's 1.2 BootNotification answer. */
export const SIMULATOR_BOOT_REFUSAL_12 =
  "[OCPP] SOAP BootNotification failed: SOAP Action must be /BootNotificationResponse";

/** The canonical 1.2 response action of a CentralSystemService operation (#55). */
const action12 = (operation) => `urn://Ocpp/Cs/2010/08/:CentralSystemService:${operation}Response`;

/**
 * Problems unless the wire exchanges are `expected`, in order, each once: every
 * request valid, answered 200 without a Fault, and each answer related to its
 * request with `answerAction`. The wire records are checked on their own, not
 * only through `received`, which the handler fills before the answer is sent.
 */
function simulatorExchanges(result, answerAction, expected) {
  const problems = [];
  if (result.refused.length > 0)
    problems.push(`the CSMS refused ${JSON.stringify(result.refused)}`);
  problems.push(
    ...sameActions(
      "the wire requests",
      result.exchanges.map(({ action }) => action),
      expected.map((action) => `/${action}`),
    ),
  );
  if (result.answers.length !== expected.length) {
    problems.push(`${result.answers.length} answers, not ${expected.length}`);
  }
  for (const answer of result.answers) {
    if (answer.status !== 200 || answer.fault !== undefined) {
      problems.push(`the CSMS answered ${JSON.stringify(answer)}`);
    }
  }
  for (const exchange of result.exchanges) {
    if (exchange.messageId === undefined || exchange.relatesTo !== exchange.messageId) {
      problems.push(`the CSMS answered ${exchange.action} on ${exchange.relatesTo}`);
    }
    if (exchange.answerAction !== answerAction(exchange.action.slice(1))) {
      problems.push(`the CSMS answered ${exchange.action} with ${exchange.answerAction}`);
    }
  }
  return problems;
}

/** Problems unless the callbacks of `version` ended as `expected`, related to their requests. */
function simulatorCallbacks(result, version, expected, answerAction) {
  const actions = SIMULATOR_CALLBACKS[version].map(([action]) => action);
  const problems = sameActions(
    "the CSMS's CALLs",
    result.sdkCalls.map(({ action }) => action),
    actions,
  );
  if (JSON.stringify(normalise(result.sdkCalls)) !== JSON.stringify(normalise(expected))) {
    problems.push(`the CALLs ended ${JSON.stringify(result.sdkCalls)}`);
  }
  problems.push(
    ...sameActions(
      "the station's answers",
      result.callbacks.map(({ action }) => action),
      actions.map((action) => `/${action}`),
    ),
  );
  for (const exchange of result.callbacks) {
    if (exchange.messageId === undefined || exchange.relatesTo !== exchange.messageId) {
      problems.push(`the station answered ${exchange.action} on ${exchange.relatesTo}`);
    }
    if (exchange.answerAction !== answerAction(exchange.action)) {
      problems.push(`the station answered ${exchange.action} with ${exchange.answerAction}`);
    }
  }
  return problems;
}

/**
 * C-sim-16: every request of the simulator's 1.6 station valid and answered,
 * in SIMULATOR_RECEIVED_16's order, with no error on its side; each callback
 * as SIMULATOR_OUTCOMES_16 says, its GetCompositeSchedule answer refused.
 */
export function simulator16(result) {
  const problems = simulatorExchanges(
    result,
    (operation) => `/${operation}Response`,
    SIMULATOR_RECEIVED_16,
  );
  if (result.received.join(",") !== SIMULATOR_RECEIVED_16.join(",")) {
    problems.push(`the CSMS handled ${result.received.join(",")}`);
  }
  if (result.simulator.length > 0) problems.push(`the simulator logged ${result.simulator}`);
  problems.push(
    ...simulatorCallbacks(result, "1.6", SIMULATOR_OUTCOMES_16, (action) => `${action}Response`),
  );
  return problems;
}

/**
 * C-sim-15: every request of the simulator's 1.5 station valid and answered,
 * in SIMULATOR_RECEIVED_15's order, with no error on its side; each callback
 * as SIMULATOR_OUTCOMES_15 says, its UnlockConnector answer refused.
 */
export function simulator15(result) {
  const problems = simulatorExchanges(
    result,
    (operation) => `/${operation}Response`,
    SIMULATOR_RECEIVED_15,
  );
  if (result.received.join(",") !== SIMULATOR_RECEIVED_15.join(",")) {
    problems.push(`the CSMS handled ${result.received.join(",")}`);
  }
  if (result.simulator.length > 0) problems.push(`the simulator logged ${result.simulator}`);
  problems.push(
    ...simulatorCallbacks(result, "1.5", SIMULATOR_OUTCOMES_15, (action) => `${action}Response`),
  );
  return problems;
}

/**
 * C-sim-12: the simulator's 1.2 station refuses the CSMS's BootNotification
 * answer for its canonical 1.2 action and sends nothing more; it answers each
 * callback with the 1.5 and 1.6 form `/<Operation>Response`, which the SDK
 * refuses as `action-mismatch`.
 */
export function simulator12(result) {
  const problems = simulatorExchanges(result, action12, ["BootNotification"]);
  if (result.received.join(",") !== "BootNotification") {
    problems.push(`the CSMS handled ${result.received.join(",")}`);
  }
  if (result.simulator.join("\n") !== SIMULATOR_BOOT_REFUSAL_12) {
    problems.push(`the simulator logged ${JSON.stringify(result.simulator)}`);
  }
  const refused = SIMULATOR_CALLBACKS["1.2"].map(([action]) => ({
    action,
    ok: false,
    kind: "invalid-response",
    message: "The response was refused: action-mismatch",
  }));
  problems.push(...simulatorCallbacks(result, "1.2", refused, (action) => `${action}Response`));
  return problems;
}

export const cells = [
  {
    id: "S-oca-16",
    of: "java",
    peer: "java-oca-ocpp16s-2.0",
    sdkRole: "station",
    run: stationCell,
    expect: ocaStation,
  },
  {
    id: "C-oca-16",
    of: "java",
    peer: "java-oca-ocpp16s-2.0",
    sdkRole: "csms",
    run: csmsCell,
    expect: ocaCsms,
  },
  {
    id: "S-steve-16",
    of: "steve",
    peer: "steve-3.15.0",
    sdkRole: "station",
    run: steveCell,
    expect: steveAccepted,
  },
  {
    id: "S-steve-12",
    of: "steve",
    peer: "steve-3.15.0",
    sdkRole: "station",
    run: steveLegacyCell("1.2"),
    expect: steveAccepted12,
  },
  {
    id: "S-steve-15",
    of: "steve",
    peer: "steve-3.15.0",
    sdkRole: "station",
    run: steveLegacyCell("1.5"),
    expect: steveAccepted15,
  },
  {
    id: "S-steve-16-callback",
    of: "steve",
    peer: "steve-3.15.0",
    sdkRole: "station",
    run: steveCallbackCell(),
    expect: steveCallback,
  },
  {
    id: "S-steve-15-callback",
    of: "steve",
    peer: "steve-3.15.0",
    sdkRole: "station",
    run: steveCallbackCell("1.5"),
    expect: steveCallback15,
  },
  {
    id: "S-steve-12-callback",
    of: "steve",
    peer: "steve-3.15.0",
    sdkRole: "station",
    run: steveCallbackCell("1.2"),
    expect: steveCallback12,
  },
  {
    id: "S-steve-16-unknown",
    of: "steve",
    peer: "steve-3.15.0",
    sdkRole: "station",
    run: steveUnknownCell,
    expect: steveUnknown,
  },
  {
    id: "S-steve-16-unknown-cxf",
    of: "steve",
    peer: "steve-3.15.0",
    sdkRole: "station",
    run: steveUnknownCxfCell,
    expect: steveUnknownCxf,
  },
  {
    id: "C-sim-16",
    of: "simulator",
    peer: `ocpp-cp-simulator@${SIMULATOR_COMMIT.slice(0, 8)}`,
    sdkRole: "csms",
    run: simulatorCell("1.6"),
    expect: simulator16,
  },
  {
    id: "C-sim-15",
    of: "simulator",
    peer: `ocpp-cp-simulator@${SIMULATOR_COMMIT.slice(0, 8)}`,
    sdkRole: "csms",
    run: simulatorCell("1.5"),
    expect: simulator15,
  },
  {
    id: "C-sim-12",
    of: "simulator",
    peer: `ocpp-cp-simulator@${SIMULATOR_COMMIT.slice(0, 8)}`,
    sdkRole: "csms",
    run: simulatorCell("1.2"),
    expect: simulator12,
  },
  {
    id: "C-cxf-16",
    of: "cxf",
    peer: "apache-cxf-4.2.5",
    sdkRole: "csms",
    run: cxfCsmsCell,
    expect: cxfCsms,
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
  const classpath =
    options.peer === "java"
      ? build()
      : options.peer === "cxf"
        ? buildCxf(options.wsdlDir)
        : undefined;
  for (const cell of chosen) {
    const scope = createScope();
    // A cell that throws at once (registerAtSteve) rejects like any other.
    const running = Promise.resolve().then(() => cell.run(scope, classpath, options));
    try {
      const { raw, ...result } = await within(running, CELL_MS, cell.id);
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
      const kind = error instanceof HarnessError ? "harness failure" : "failed";
      console.error(`${cell.id}: ${kind}: ${error.message}`);
    } finally {
      // Peers stopped and servers closed, a cell that timed out included.
      try {
        await scope.close();
        // A cell that timed out may still hold an operation: let it reach the
        // closed scope, which refuses it or releases what it acquired.
        await within(
          running.catch(() => {}),
          CELL_MS,
          `${cell.id} after its end`,
        );
        await scope.drained();
      } catch (error) {
        failed = true;
        console.error(`${cell.id}: harness failure while cleaning up: ${error.message}`);
      }
    }
  }
  if (options.writeEvidence && !failed) {
    const committed = options.peer === "simulator" ? simulatorEvidence : committedEvidence;
    mkdirSync(committed, { recursive: true });
    for (const cell of chosen) {
      writeFileSync(
        join(committed, `${cell.id}.json`),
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
