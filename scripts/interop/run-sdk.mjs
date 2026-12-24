// Runs the SDK against the pinned ocpp-interop peers and writes the evidence
// (#29). The SDK runs on the host as a consumer of its packed tarball
// (consumer.mjs); each peer runs in a container by the digest of
// docs/interop/pins.json and reaches the host through host.docker.internal.
//
//   mise exec -- bun run build
//   mise exec -- node scripts/interop/run-sdk.mjs NEW_OUTPUT_DIRECTORY [--write-evidence] [--runtime RUNTIME]
//
// A run covers the cells of every runtime, each from its own consumer
// directory (`consumer-<runtime>`); `--runtime` runs only the cells of one.
// Raw outputs go to the output directory, the normalised evidence to its
// `evidence/` directory; `--write-evidence` also writes that evidence to
// docs/interop/evidence/sdk/, unless a cell failed: replacing the whole
// directory, or with `--runtime` only that runtime's cells. Exits 1 when a
// cell failed, 2 on a usage error.
//
// Facts about the peers come from otfabric/ocpp-interop v0.10.1; citations
// are paths in that repository.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { prepareConsumers, runtimeCommands } from "./consumer.mjs";
import {
  cells,
  classify,
  correlateMessageIds,
  eventAssertions,
  normaliseEvidence,
  stableStringify,
  statuses,
} from "./scenarios.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const committedEvidence = join(root, "docs", "interop", "evidence", "sdk");
const usage =
  "Usage: node scripts/interop/run-sdk.mjs NEW_OUTPUT_DIRECTORY [--write-evidence] [--runtime RUNTIME]";

// The runtimes the SDK may run under here, each with cells: consumer.mjs
// knows how to install and launch each. A run covers them all unless
// `--runtime` names one.
export const runtimes = ["node", "bun"];

/**
 * `{ out, writeEvidence, runtimes, filtered }` from the command line, where
 * `runtimes` lists the runtimes to run and `filtered` tells whether
 * `--runtime` narrowed them; throws on misuse, a repeated `--runtime` and
 * an output directory that already exists included.
 */
export function parseArguments(argv) {
  const positional = [];
  let writeEvidence = false;
  let runtime;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--write-evidence") {
      writeEvidence = true;
    } else if (argument === "--runtime") {
      if (runtime !== undefined) throw new TypeError(usage);
      runtime = argv[index + 1];
      index += 1;
      if (runtime === undefined) throw new TypeError(usage);
    } else if (argument.startsWith("--")) {
      throw new TypeError(usage);
    } else {
      positional.push(argument);
    }
  }
  if (positional.length !== 1) throw new TypeError(usage);
  if (existsSync(positional[0])) {
    throw new TypeError("The output directory already exists: " + positional[0] + "\n" + usage);
  }
  if (runtime === undefined) {
    return { out: positional[0], writeEvidence, runtimes: [...runtimes], filtered: false };
  }
  if (!runtimes.includes(runtime)) {
    throw new TypeError("Unsupported runtime: " + runtime + " (" + runtimes.join(", ") + ")");
  }
  return { out: positional[0], writeEvidence, runtimes: [runtime], filtered: true };
}

/**
 * The content of environment.json: the version of each runtime run, the
 * Docker server version, the image digests and the packed SDK's digest.
 */
export function environment({ runtimes: run, docker, images, sdkSha256 }) {
  return {
    runtimes: Object.fromEntries(
      run.map((runtime) => [runtime, runtimeCommands(runtime).version()]),
    ),
    docker,
    images,
    sdkSha256,
  };
}

const find = (events, predicate) => events.find((event) => event && predicate(event));

// The peer stations whose `connection-opened` carries `subprotocol: null`
// instead of the one negotiated on the wire. The contract lists the field
// (docs/CONTAINER_CONTRACT.md:438) without saying it may be null, so this
// rests on the runs: the ocpp-go station wrote null in every C-go-201 run
// (docs/interop/evidence/sdk/201-C-go-201.json). Any other station must
// report the subprotocol of the cell's edition.
const unexposedSubprotocol = new Set(["lorenzodonini"]);

// The transport each SDK program picks, by role and runtime: sdk-csms.mjs
// serves through `ws` under Node and `Bun.serve` under Bun, sdk-station.mjs
// connects through `ws` under Node and Bun's global WebSocket under Bun.
const sdkTransports = {
  csms: { node: "wsServerAdapter", bun: "bunServerAdapter" },
  station: { node: "wsClient", bun: "globalClient" },
};

/**
 * The SDK program's first line reports the runtime it observed and the
 * transport it picked: the only record of either in a cell's evidence,
 * since the cell's id and runtime come from its static definition.
 */
function runtimeAssertion(cell, sdk) {
  const transport = sdkTransports[cell.sdkRole]?.[cell.runtime];
  const [first] = sdk;
  return {
    name: "SDK runs under " + cell.runtime + " through " + transport,
    ok:
      transport !== undefined &&
      first?.event === "runtime" &&
      first.runtime === cell.runtime &&
      first.transport === transport,
  };
}

/**
 * The assertions of a cell where the SDK is the CSMS and the peer the
 * station, from both ends: the peer's result document and events
 * (docs/CONTAINER_CONTRACT.md:426-507), and the SDK program's events.
 */
export function csmsAssertions(cell, { sdk, peer, boot, peerExit }) {
  const subprotocol = "ocpp" + cell.version;
  const expectedReset = resets[cell.version];
  const answered = find(
    sdk,
    (event) => event.event === "call-answered" && event.action === "BootNotification",
  );
  const reset = find(sdk, (event) => event.event === "call-result" && event.action === "Reset");
  const received = find(
    peer,
    (event) => event.event === "call-received" && event.action === "Reset",
  );
  const sdkSession = find(sdk, (event) => event.event === "session-opened");
  const peerSession = find(peer, (event) => event.event === "connection-opened");
  const sdkClosed = find(sdk, (event) => event.event === "connection-closed");
  const peerClosed = find(peer, (event) => event.event === "connection-closed");
  return [
    runtimeAssertion(cell, sdk),
    {
      name: "peer BootNotification is Accepted",
      ok:
        boot?.ok === true &&
        boot.version === cell.version &&
        boot.operation === "BootNotification" &&
        boot.response?.status === "Accepted",
    },
    correlateMessageIds(
      "BootNotification",
      { messageId: boot?.messageId, action: boot?.operation },
      answered,
    ),
    {
      name: "SDK Reset result is Accepted",
      ok: reset?.ok === true && reset.response?.status === "Accepted",
    },
    correlateMessageIds("Reset", reset, received),
    {
      name: "peer receives Reset " + expectedReset?.type,
      ok:
        expectedReset !== undefined &&
        JSON.stringify(received?.payload) === JSON.stringify(expectedReset),
    },
    { name: "SDK session negotiates " + subprotocol, ok: sdkSession?.subprotocol === subprotocol },
    {
      name: "peer session negotiates " + subprotocol,
      ok:
        peerSession !== undefined &&
        (peerSession.subprotocol === subprotocol ||
          (peerSession.subprotocol === null && unexposedSubprotocol.has(cell.peer))),
    },
    // A station that crashed or closed on its own would leave the SDK a
    // remote close: the cell asserts that the SDK ended the session.
    { name: "SDK closes the connection first", ok: sdkClosed?.initiator === "local" },
    // sdk-csms.mjs ends with close(listener), and a listener closes its
    // connections with 1001, going away (transports/websocket/listen.ts),
    // not 1000: anything else, or an unclean close, is a dropped connection.
    {
      name: "SDK closes the connection cleanly with 1001",
      ok: sdkClosed?.clean === true && sdkClosed.code === 1001,
    },
    {
      name: "both ends report the same close code",
      ok: peerClosed?.code === undefined || sdkClosed?.code === peerClosed.code,
    },
    ...eventAssertions("SDK", sdk, ["connection-opened", "session-opened", "connection-closed"]),
    ...eventAssertions("peer", peer, [
      "ready",
      "connection-opened",
      "call-received",
      "connection-closed",
    ]),
    // `client run` exits 1 when the CSMS closes the connection
    // (docs/CONTAINER_CONTRACT.md:153-164): the station saw the SDK's close.
    { name: "peer station exits 1 once the SDK closes the connection", ok: peerExit === 1 },
    ...(reproductions[cell.id]?.({ sdk, peer }) ?? []),
  ];
}

// The Reset of each edition, which the peer CSMS calls on the SDK station and
// the SDK CSMS (sdk-csms.mjs) calls on the peer station: on 1.6, the
// fixture's `resetSoft` sample (fixtures/v16/baseline/fixture.json:104), the
// one the M0 baseline sends (docs/interop/run-ocpp16j.sh); on 2.0.1 and 2.1,
// its `resetImmediate` sample (fixtures/v201/baseline/fixture.json:155,
// v21/baseline/fixture.json:200). The station fixtures answer each one
// Accepted (v16:52, v201:67, v21:78).
const resets = {
  1.6: { type: "Soft" },
  "2.0.1": { type: "Immediate" },
  2.1: { type: "Immediate" },
};

// The assertions, by cell, that show the upstream defect scenarios.mjs lists
// for it (`reproduces`), on the raw data before normalisation.
const reproductions = {
  // The ocpp-go 2.0.1 station writes `"statusInfo": null` in its Reset answer
  // (ocpp-interop docs/COMPATIBILITY.md:300), which it logs as it wrote it:
  // the null must be on its answer to the SDK's own Reset, and the SDK must
  // refuse that answer for its schema.
  "C-go-201": ({ sdk, peer }) => {
    const reset = find(sdk, (event) => event.event === "call-result" && event.action === "Reset");
    const answered = find(
      peer,
      (event) =>
        event.event === "call-answered" &&
        event.action === "Reset" &&
        typeof reset?.messageId === "string" &&
        event.messageId === reset.messageId,
    );
    const { payload } = answered ?? {};
    return [
      {
        name: "peer Reset answer carries statusInfo null",
        ok: payload !== null && typeof payload === "object" && payload.statusInfo === null,
      },
      {
        name: "SDK refuses the Reset answer as invalid-response",
        ok: reset?.ok === false && reset.error === "invalid-response",
      },
    ];
  },
};

/**
 * The assertions of a cell where the SDK is the station and the peer the
 * CSMS, from both ends: the result document of the Reset the peer called
 * and its events (docs/CONTAINER_CONTRACT.md:426-507), and the SDK program's
 * events.
 */
export function stationAssertions(cell, { sdk, peer, reset, peerExit }) {
  const subprotocol = "ocpp" + cell.version;
  const expectedReset = resets[cell.version];
  const booted = find(
    sdk,
    (event) => event.event === "call-result" && event.action === "BootNotification",
  );
  const bootReceived = find(
    peer,
    (event) => event.event === "call-received" && event.action === "BootNotification",
  );
  const resetReceived = find(
    sdk,
    (event) => event.event === "call-received" && event.action === "Reset",
  );
  const resetAnswered = find(
    sdk,
    (event) => event.event === "call-answered" && event.action === "Reset",
  );
  const sdkSession = find(sdk, (event) => event.event === "session-opened");
  const peerSession = find(peer, (event) => event.event === "connection-opened");
  const sdkClosed = find(sdk, (event) => event.event === "connection-closed");
  const peerClosed = find(peer, (event) => event.event === "connection-closed");
  return [
    runtimeAssertion(cell, sdk),
    {
      name: "SDK BootNotification is Accepted",
      ok: booted?.ok === true && booted.response?.status === "Accepted",
    },
    correlateMessageIds("BootNotification", booted, bootReceived),
    {
      name: "peer Reset result is Accepted",
      ok:
        reset?.ok === true &&
        reset.version === cell.version &&
        reset.operation === "Reset" &&
        reset.response?.status === "Accepted",
    },
    correlateMessageIds(
      "Reset",
      { messageId: reset?.messageId, action: reset?.operation },
      resetReceived,
    ),
    {
      name: "SDK receives Reset " + expectedReset?.type,
      ok:
        expectedReset !== undefined &&
        JSON.stringify(resetReceived?.payload) === JSON.stringify(expectedReset),
    },
    // sdk-station.mjs prints `call-answered` once the transport took its
    // CALLRESULT for Reset: it must answer the Reset it received, Accepted.
    { name: "SDK answers Reset", ok: resetAnswered !== undefined },
    correlateMessageIds("SDK Reset answer", resetReceived, resetAnswered),
    { name: "SDK Reset answer is Accepted", ok: resetAnswered?.response?.status === "Accepted" },
    { name: "SDK session negotiates " + subprotocol, ok: sdkSession?.subprotocol === subprotocol },
    {
      name: "peer session negotiates " + subprotocol,
      ok: peerSession?.subprotocol === subprotocol,
    },
    // The SDK station closes once its Reset answer is out: a CSMS that closed
    // first, or a lost connection, would leave it another initiator.
    { name: "SDK closes the connection first", ok: sdkClosed?.initiator === "local" },
    // A lost connection (1006, not clean) would otherwise pass with evidence
    // other than the committed clean close.
    {
      name: "SDK closes the connection cleanly with 1000",
      ok: sdkClosed?.clean === true && sdkClosed.code === 1000,
    },
    // The ocpp-go CSMS reports `code: null`, the contract's unexposed value
    // (docs/CONTAINER_CONTRACT.md:453-458): only a reported code is compared.
    {
      name: "both ends report the same close code",
      ok:
        peerClosed?.code === undefined ||
        peerClosed.code === null ||
        sdkClosed?.code === peerClosed.code,
    },
    ...eventAssertions("SDK", sdk, [
      "connection-opened",
      "session-opened",
      "call-received",
      "call-answered",
      "connection-closed",
    ]),
    ...eventAssertions("peer", peer, [
      "ready",
      "connection-opened",
      "call-received",
      "connection-closed",
      "stopped",
    ]),
    // `server` removes its ready file, closes its sessions, writes `stopped`
    // and exits 0 on SIGTERM (docs/CONTAINER_CONTRACT.md:135-149), which
    // `docker stop` sends.
    { name: "peer CSMS exits 0 once stopped", ok: peerExit === 0 },
  ];
}

// The events of the killed peer, in order.
const firstPeerEvents = ["ready", "connection-opened", "call-received", "call-answered"];

/**
 * The assertions of the reconnect scenario, where the SDK is a station that
 * loses its first peer CSMS (killed) and reconnects to a second one on the
 * same port (runReconnectCell), from both ends. `peer` holds the events of
 * both peers, each tagged with its `instance`, 1 or 2; `firstExit` and
 * `secondExit` are the exit codes `docker wait` gave for each.
 */
export function reconnectAssertions(cell, { sdk, peer, firstExit, secondExit }) {
  const subprotocol = "ocpp" + cell.version;
  const of = (name) => sdk.filter((event) => event?.event === name);
  const opened = of("connection-opened");
  const sessions = of("session-opened");
  const closed = of("connection-closed");
  const boots = of("call-result").filter(({ action }) => action === "BootNotification");
  const scheduled = of("reconnect-scheduled");
  const peerOf = (instance) => peer.filter((event) => event?.instance === instance);
  const bootReceived = (instance) =>
    find(
      peerOf(instance),
      (event) => event.event === "call-received" && event.action === "BootNotification",
    );
  const peerOpened = (instance) =>
    find(peerOf(instance), (event) => event.event === "connection-opened");
  const accepted = (result) => result?.ok === true && result.response?.status === "Accepted";
  const [firstClosed, lastClosed] = closed;
  return [
    runtimeAssertion(cell, sdk),
    { name: "SDK first BootNotification is Accepted", ok: accepted(boots[0]) },
    correlateMessageIds("first BootNotification", boots[0], bootReceived(1)),
    {
      name: "SDK first session negotiates " + subprotocol,
      ok: sessions[0]?.subprotocol === subprotocol,
    },
    {
      name: "first peer session negotiates " + subprotocol,
      ok: peerOpened(1)?.subprotocol === subprotocol,
    },
    // A killed process sends no close frame: the SDK sees the socket end,
    // 1006, and an unclean close it did not start is the network's
    // (transports/websocket/core/bridge.ts). A clean close would mean the
    // peer closed it, which is not the scenario.
    {
      name: "SDK loses the first connection as 1006, unclean, network",
      ok:
        firstClosed !== undefined &&
        firstClosed.connectionId === opened[0]?.connectionId &&
        firstClosed.code === 1006 &&
        firstClosed.clean === false &&
        firstClosed.initiator === "network",
    },
    // Only the first attempt is printed: how many the second peer refuses
    // while it boots varies between runs.
    {
      name: "SDK schedules reconnection attempt 1",
      ok: scheduled.length === 1 && scheduled[0].attempt === 1,
    },
    {
      name: "SDK reopens on a new connection negotiating " + subprotocol,
      ok:
        opened[1] !== undefined &&
        opened[1].connectionId !== opened[0]?.connectionId &&
        sessions[1]?.connectionId === opened[1].connectionId &&
        sessions[1].subprotocol === subprotocol,
    },
    {
      name: "second peer session negotiates " + subprotocol,
      ok: peerOpened(2)?.subprotocol === subprotocol,
    },
    { name: "SDK second BootNotification is Accepted", ok: accepted(boots[1]) },
    correlateMessageIds("second BootNotification", boots[1], bootReceived(2)),
    {
      name: "SDK closes the second connection cleanly with 1000",
      ok:
        lastClosed !== undefined &&
        lastClosed.connectionId === opened[1]?.connectionId &&
        lastClosed.code === 1000 &&
        lastClosed.clean === true &&
        lastClosed.initiator === "local",
    },
    {
      name: "SDK opens two connections",
      ok: opened.length === 2 && sessions.length === 2 && closed.length === 2 && boots.length === 2,
    },
    // Killed once it logged its answer (runReconnectCell): nothing after it,
    // no `connection-closed` nor `stopped`.
    {
      name: "first peer writes " + firstPeerEvents.join(", "),
      ok:
        peerOf(1)
          .map((event) => event.event)
          .join() === firstPeerEvents.join(),
    },
    ...eventAssertions("second peer", peerOf(2), [
      "ready",
      "connection-opened",
      "call-received",
      "connection-closed",
      "stopped",
    ]),
    // `docker kill` sends SIGKILL: 128 + 9.
    { name: "first peer CSMS is killed (137)", ok: firstExit === 137 },
    { name: "second peer CSMS exits 0 once stopped", ok: secondExit === 0 },
  ];
}

/** `16-C-mh-16.json`: the version without its dots, then the cell id. */
export function evidenceFileName(cell) {
  return cell.version.replaceAll(".", "") + "-" + cell.id + ".json";
}

/**
 * The committed evidence of a run, by file name: `summary.json`, then one
 * normalised file per cell. Nothing in it changes between two runs of the
 * same pins (no time, duration, port or id); environment.json, which does,
 * is written to the run directory only.
 *
 * The summary lists its cells in the order of the `cells` option (the
 * `cells` list by default), whatever the order they ran in. `kept` adds
 * the summary entries of cells that did not run, which take their place in
 * that order too.
 */
export function evidenceFiles(outcomes, pins, { cells: order = cells, kept = [] } = {}) {
  const ran = outcomes.map(({ cell, status, reasons }) => ({
    cell,
    entry: { id: cell.id, status, reasons: [...reasons], evidence: evidenceFileName(cell) },
  }));
  const keptEntries = kept.map((entry) => ({ cell: cellOf(order, entry.id), entry }));
  const listed = [...ran, ...keptEntries].toSorted(
    (left, right) => position(order, left.cell) - position(order, right.cell),
  );
  const peers = [...new Set(listed.map(({ cell }) => cell.peer))].toSorted();
  const summary = {
    interop: { version: pins.version, commit: pins.commit, contract: pins.contract },
    peers: Object.fromEntries(peers.map((peer) => [peer, pins.images[peer]])),
    cells: listed.map(({ entry }) => entry),
  };
  const files = new Map([["summary.json", stableStringify(summary)]]);
  for (const outcome of outcomes) {
    files.set(evidenceFileName(outcome.cell), stableStringify(normaliseEvidence(outcome)));
  }
  return files;
}

function cellOf(order, id) {
  const cell = order.find((candidate) => candidate.id === id);
  if (cell === undefined) throw new Error("Unknown cell: " + id);
  return cell;
}

function position(order, cell) {
  const index = order.findIndex((candidate) => candidate.id === cell.id);
  if (index === -1) throw new Error("Unknown cell: " + cell.id);
  return index;
}

function writeFiles(directory, files) {
  mkdirSync(directory, { recursive: true });
  for (const [name, content] of files) writeFileSync(join(directory, name), content);
}

/**
 * Writes the evidence of the run to `directory`, which the harness owns, and
 * returns true; returns false and leaves the directory untouched when any
 * cell failed.
 *
 * An unfiltered run replaces every JSON file of the directory. A `filtered`
 * run (`--runtime`) replaces only the files of the cells it ran, and its
 * summary keeps the committed entries of the listed cells it did not run, so
 * that it still lists every cell, in the order of the `cells` option; the
 * files of cells no longer listed go, like their entries.
 */
export function publishEvidence(
  directory,
  outcomes,
  pins,
  { filtered = false, cells: order = cells } = {},
) {
  if (outcomes.some(({ status }) => status === statuses.fail)) return false;
  mkdirSync(directory, { recursive: true });
  let kept = [];
  if (filtered) {
    const ran = new Set(outcomes.map(({ cell }) => cell.id));
    kept = committedEntries(directory).filter(
      ({ id }) => !ran.has(id) && order.some((cell) => cell.id === id),
    );
    const listed = new Set(order.map(evidenceFileName));
    for (const name of readdirSync(directory)) {
      if (name.endsWith(".json") && name !== "summary.json" && !listed.has(name)) {
        rmSync(join(directory, name));
      }
    }
  } else {
    for (const name of readdirSync(directory)) {
      if (name.endsWith(".json")) rmSync(join(directory, name));
    }
  }
  writeFiles(directory, evidenceFiles(outcomes, pins, { cells: order, kept }));
  return true;
}

/** The cell entries of the summary.json of `directory`, none without one. */
function committedEntries(directory) {
  const summary = join(directory, "summary.json");
  if (!existsSync(summary)) return [];
  return JSON.parse(readFileSync(summary, "utf8")).cells;
}

/**
 * Runs a command to its end, within `timeoutMs`, after which it is killed:
 * `{ code, signal, stdout, stderr, timedOut }`. Never rejects on its status.
 */
function execute(command, args, { timeoutMs = 60_000 } = {}) {
  return new Promise((done) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      done({ code: null, signal: null, stdout, stderr: stderr + error.message, timedOut });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      done({ code, signal, stdout, stderr, timedOut });
    });
  });
}

const docker = (args, options) => execute("docker", args, options);

/** Each line of a JSON Lines text that parses, in order. */
function jsonLines(text) {
  const records = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      records.push({ unparsed: line });
    }
  }
  return records;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * Waits for the readiness file of a peer (docs/CONTAINER_CONTRACT.md:51-64),
 * as docs/interop/run-ocpp16j.sh does: `{ ready, exitCode }`, where
 * `exitCode` is that of a container that stopped before it was ready.
 */
async function waitReady(container, run = docker) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const probe = await run(["exec", container, "test", "-f", "/run/ocpp-interop/ready"]);
    if (probe.code === 0) return { ready: true, exitCode: undefined };
    const state = await run([
      "inspect",
      "--format",
      "{{.State.Running}} {{.State.ExitCode}}",
      container,
    ]);
    const [running, exitCode] = state.stdout.trim().split(" ");
    if (running !== "true") return { ready: false, exitCode: Number(exitCode) };
    await sleep(250);
  }
  return { ready: false, exitCode: undefined };
}

/**
 * The SDK program, its JSON lines as they come, and its end. `release`
 * writes one line on its standard input and ends it: `reset` tells
 * sdk-csms.mjs to call Reset, `close` tells sdk-station.mjs and sdk-station-reconnect.mjs to close.
 * `awaitEvent` resolves with the first line that matches, or undefined once
 * the program ended without one.
 */
function launchSdk(consumer, script, args, raw) {
  const { command, args: launchArgs } = consumer.launch(script);
  const child = spawn(command, [...launchArgs, ...args], {
    cwd: consumer.directory,
    stdio: ["pipe", "pipe", "pipe"],
  });
  // A program that already ended only misses the line: its exit is the report.
  child.stdin.on("error", () => {});
  const release = (line) => child.stdin.end(line + "\n");
  const events = [];
  let stderr = "";
  let onListening;
  const listening = new Promise((done) => (onListening = done));
  let waiters = [];
  const awaitEvent = (predicate) => {
    const seen = events.find(predicate);
    if (seen !== undefined) return Promise.resolve(seen);
    return new Promise((done) => waiters.push({ predicate, done }));
  };
  createInterface({ input: child.stdout }).on("line", (line) => {
    const event = parseJson(line) ?? { unparsed: line };
    events.push(event);
    if (event.event === "listening") onListening(event.port);
    const matched = waiters.filter(({ predicate }) => predicate(event));
    waiters = waiters.filter((waiter) => !matched.includes(waiter));
    for (const { done } of matched) done(event);
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  const exited = new Promise((done) => {
    child.on("close", (exitCode, signal) => {
      onListening(undefined);
      for (const { done } of waiters) done(undefined);
      writeFileSync(join(raw, "sdk.jsonl"), events.map((e) => JSON.stringify(e) + "\n").join(""));
      writeFileSync(join(raw, "sdk.stderr.log"), stderr);
      done({ exitCode, signal });
    });
  });
  return { child, events, listening, exited, release, awaitEvent };
}

/**
 * The exit code a `docker wait` printed, or null when the wait itself failed
 * or printed no code: `Number("")` is 0, which would read as a clean exit.
 */
export function waitedExit(waited) {
  const printed = waited.stdout.trim();
  return waited.code === 0 && /^\d+$/.test(printed) ? Number(printed) : null;
}

/** Resolves `promise`, or `fallback` once `ms` elapsed. */
const within = (promise, ms, fallback) => Promise.race([promise, sleep(ms).then(() => fallback)]);

// The identity the peers' baseline fixture lists (fixtures/*/baseline/fixture.json:8).
const stationIdentity = "OT-FABRIC-TEST-001";

// A peer station reaches the SDK on the host by this name, on Linux too.
const hostGateway = "--add-host=host.docker.internal:host-gateway";

/** `docker run` of a peer command with no network: it exits before any. */
const offline = (image, ...command) => ["run", "--rm", "--network", "none", image, ...command];

/** A peer station connecting to `url` (docs/CONTAINER_CONTRACT.md:153-174). */
const clientRun = (cell, url) => {
  const target = ["--version", cell.version, "--url", url, "--station", stationIdentity];
  return ["client", "run", ...target, "--security-profile", String(cell.profile)];
};

/**
 * Runs one cell where the SDK is the CSMS: the SDK listens on the host, the
 * peer station connects to it (`client run`), the harness drives the peer's
 * BootNotification (`call`, docs/CONTAINER_CONTRACT.md:186-198), and the SDK
 * calls Reset once that call returned, so that the peer logs the result of
 * its BootNotification before it receives Reset in every run. Returns the observation classify
 * takes and the evidence records. `docker` and `launch` replace the docker
 * CLI and the SDK program in tests.
 */
export async function runCsmsCell(
  cell,
  { image, consumer, raw, created, suffix },
  { docker: run = docker, launch = launchSdk } = {},
) {
  const peerExits = [];
  const records = [];
  const observation = { attempted: true, peerExits, ready: false, timedOut: false };

  // A peer exits 5 on an unsupported version, role or profile before any
  // network access (docs/CONTAINER_CONTRACT.md:115-117): probed on no network
  // first, so that a 5 stops the cell before the SDK is launched. A supported
  // combination fails to connect there, and exits 3.
  const probe = await run(
    offline(image, ...clientRun(cell, "ws://127.0.0.1:9/ocpp"), "--connect-timeout-ms", "1000"),
    { timeoutMs: 30_000 },
  );
  writeFileSync(join(raw, "probe.log"), probe.stdout + probe.stderr);
  if (probe.code !== 3) {
    peerExits.push(probe.code ?? -1);
    return { observation, records };
  }

  const fixture = await run(offline(image, "print-fixture", "--version", cell.version));
  writeFileSync(join(raw, "fixture.json"), fixture.stdout);
  peerExits.push(fixture.code ?? -1);
  const bootPayload = parseJson(fixture.stdout)?.samples?.boot?.payload;
  if (fixture.code !== 0 || bootPayload === undefined) return { observation, records };

  const network = "ocpp-ts-sdk-interop-" + suffix;
  // Recorded before it is created, so that a create that fails half-way
  // leaves nothing behind; removing an absent network only fails quietly.
  created.networks.push(network);
  const madeNetwork = await run(["network", "create", network]);
  if (madeNetwork.code !== 0) throw new Error("docker network create: " + madeNetwork.stderr);

  const sdk = launch(
    consumer,
    "sdk-csms.mjs",
    ["--version", cell.version, "--timeout-ms", "30000"],
    raw,
  );
  observation.sdkLaunched = true;
  // Whatever throws from here on (docker run, a write), the SDK child is
  // stopped rather than left listening.
  let reported = false;
  try {
    const port = await within(sdk.listening, 15_000, undefined);
    let boot = null;
    let peerExit = null;
    if (port !== undefined) {
      const container = "ocpp-ts-sdk-interop-" + cell.id + "-" + suffix;
      const detached = ["run", "-d", "--name", container, "--network", network, hostGateway, image];
      const url = "ws://host.docker.internal:" + port + "/ocpp";
      // Recorded first, for the same reason: `rm -f` tolerates its absence.
      created.containers.push(container);
      const started = await run([...detached, ...clientRun(cell, url)]);
      if (started.code !== 0) throw new Error("docker run: " + started.stderr);

      const readiness = await waitReady(container, run);
      observation.ready = readiness.ready;
      if (readiness.exitCode === 5) {
        // The probe found the combination supported, and the contract has the 5
        // before any network access: with the SDK launched, it is a failure.
        // Stop the SDK rather than wait for its timeout, and keep its report.
        peerExits.push(5);
        sdk.child.kill("SIGKILL");
      }
      if (readiness.ready) {
        const payload = JSON.stringify(bootPayload);
        const call = await run(
          ["exec", container, "ocpp-interop", "call", "BootNotification", "--payload", payload],
          { timeoutMs: 20_000 },
        );
        writeFileSync(join(raw, "boot-notification.json"), call.stdout);
        peerExits.push(call.code ?? -1);
        boot = parseJson(call.stdout);
        sdk.release("reset");
      }

      // The peer's `client run` ends once the SDK closed the connection.
      const waited = await run(["wait", container], { timeoutMs: 40_000 });
      if (waited.timedOut) observation.timedOut = true;
      else peerExit = waitedExit(waited);
      const logs = await run(["logs", container]);
      writeFileSync(join(raw, "peer.jsonl"), logs.stdout);
      writeFileSync(join(raw, "peer.stderr.log"), logs.stderr);
      records.push(...jsonLines(logs.stdout).map((value) => ({ side: "peer", value })));
      if (boot !== null) records.push({ side: "peer", value: { result: boot } });
    }

    const ended = await within(sdk.exited, 40_000, undefined);
    if (ended === undefined) {
      observation.timedOut = true;
      sdk.child.kill("SIGKILL");
      observation.sdk = await sdk.exited;
    } else {
      observation.sdk = ended;
    }
    records.unshift(...sdk.events.map((value) => ({ side: "sdk", value })));
    const peerEvents = records.filter(({ side }) => side === "peer").map(({ value }) => value);
    observation.assertions = csmsAssertions(cell, {
      sdk: sdk.events,
      peer: peerEvents,
      boot,
      peerExit,
    });
    reported = true;
    return { observation, records };
  } finally {
    if (!reported) sdk.child.kill("SIGKILL");
  }
}

/** The host port `docker port` gives for a published container port, or undefined. */
function publishedPort(text) {
  const match = /:(\d+)\s*$/m.exec(text);
  return match === null ? undefined : Number(match[1]);
}

/**
 * Runs one cell where the SDK is the station: the peer CSMS (`server`,
 * docs/CONTAINER_CONTRACT.md:126-149) publishes its port 9000 on the host's
 * loopback, the SDK connects to it and sends the fixture's BootNotification,
 * and the harness has the peer call Reset on the SDK (`call --station`,
 * :186-198) once the SDK reported that answer. The SDK answers Reset, and
 * closes once that call returned, whatever its result, and the harness
 * released it: a close as soon as the answer is out races the peer's control
 * socket, whose call then reports connection-lost. `docker stop` then ends
 * the peer, which writes `stopped` and exits 0. The peer's capabilities gate
 * the cell before this runs, and a `server` that supports the combination
 * listens rather than exits: no offline probe, a 5 at readiness stops the
 * cell before the SDK is launched.
 * Returns the observation classify takes and the evidence records. `docker`
 * and `launch` replace the docker CLI and the SDK program in tests.
 */
export async function runStationCell(
  cell,
  { image, consumer, raw, created, suffix },
  { docker: run = docker, launch = launchSdk } = {},
) {
  const peerExits = [];
  const records = [];
  const observation = { attempted: true, peerExits, ready: false, timedOut: false };

  const fixture = await run(offline(image, "print-fixture", "--version", cell.version));
  writeFileSync(join(raw, "fixture.json"), fixture.stdout);
  peerExits.push(fixture.code ?? -1);
  const bootPayload = parseJson(fixture.stdout)?.samples?.boot?.payload;
  if (fixture.code !== 0 || bootPayload === undefined) return { observation, records };

  const network = "ocpp-ts-sdk-interop-" + suffix;
  // Recorded before they are created, as in runCsmsCell.
  created.networks.push(network);
  const madeNetwork = await run(["network", "create", network]);
  if (madeNetwork.code !== 0) throw new Error("docker network create: " + madeNetwork.stderr);
  const container = "ocpp-ts-sdk-interop-" + cell.id + "-" + suffix;
  created.containers.push(container);
  const detached = ["run", "-d", "--name", container, "--network", network];
  // Published on the host's loopback only, at an ephemeral port.
  const published = ["-p", "127.0.0.1::9000", image];
  const server = ["server", "--version", cell.version, "--security-profile", String(cell.profile)];
  const started = await run([...detached, ...published, ...server]);
  if (started.code !== 0) throw new Error("docker run: " + started.stderr);

  /** Collects the peer's events. */
  const collectPeer = async () => {
    const logs = await run(["logs", container]);
    writeFileSync(join(raw, "peer.jsonl"), logs.stdout);
    writeFileSync(join(raw, "peer.stderr.log"), logs.stderr);
    records.push(...jsonLines(logs.stdout).map((value) => ({ side: "peer", value })));
  };

  const readiness = await waitReady(container, run);
  observation.ready = readiness.ready;
  if (!readiness.ready) {
    // The SDK is not launched yet: a 5 here is the peer's, before any network
    // access (docs/CONTAINER_CONTRACT.md:115-117).
    if (readiness.exitCode !== undefined) peerExits.push(readiness.exitCode);
    await collectPeer();
    return { observation, records };
  }
  const port = publishedPort((await run(["port", container, "9000/tcp"])).stdout);
  if (port === undefined) throw new Error("docker port: no host port for 9000/tcp");

  const target = ["--version", cell.version, "--url", "ws://127.0.0.1:" + port + "/ocpp"];
  const boot = ["--boot", JSON.stringify(bootPayload), "--timeout-ms", "30000"];
  const sdk = launch(consumer, "sdk-station.mjs", [...target, ...boot], raw);
  observation.sdkLaunched = true;
  let reported = false;
  try {
    let reset = null;
    const booted = await within(
      sdk.awaitEvent(
        (event) => event.event === "call-result" && event.action === "BootNotification",
      ),
      20_000,
      undefined,
    );
    if (booted?.ok === true) {
      const call = ["call", "--station", stationIdentity, "Reset"];
      const payload = ["--payload", JSON.stringify(resets[cell.version])];
      const called = await run(["exec", container, "ocpp-interop", ...call, ...payload], {
        timeoutMs: 20_000,
      });
      writeFileSync(join(raw, "reset.json"), called.stdout);
      peerExits.push(called.code ?? -1);
      reset = parseJson(called.stdout);
      sdk.release("close");
    }

    const ended = await within(sdk.exited, 40_000, undefined);
    if (ended === undefined) {
      observation.timedOut = true;
      sdk.child.kill("SIGKILL");
      observation.sdk = await sdk.exited;
    } else {
      observation.sdk = ended;
    }

    // SIGTERM: the server closes its sessions, writes `stopped` and exits 0.
    let peerExit = null;
    await run(["stop", container], { timeoutMs: 30_000 });
    const waited = await run(["wait", container], { timeoutMs: 30_000 });
    if (waited.timedOut) observation.timedOut = true;
    else peerExit = waitedExit(waited);
    await collectPeer();
    if (reset !== null) records.push({ side: "peer", value: { result: reset } });

    records.unshift(...sdk.events.map((value) => ({ side: "sdk", value })));
    const peerEvents = records.filter(({ side }) => side === "peer").map(({ value }) => value);
    observation.assertions = stationAssertions(cell, {
      sdk: sdk.events,
      peer: peerEvents,
      reset,
      peerExit,
    });
    reported = true;
    return { observation, records };
  } finally {
    if (!reported) sdk.child.kill("SIGKILL");
  }
}

// The bounds of the reconnect scenario, in milliseconds. `reconnect` runs from
// the second peer's readiness to the SDK's second BootNotification result:
// the SDK retries every 500 ms (sdk-station-reconnect.mjs). What it measures
// is `afterMs` on its stderr (raw outputs), from the loss of the first
// connection to the opening of the second: that delay includes the harness
// waiting for the killed peer and collecting its logs, the second peer's
// start (port retries included) and boot, and the attempts refused meanwhile,
// so it varies with the host. `reconnect` bounds only the part after readiness, far
// above one 500 ms retry. `answered` bounds the wait for the first peer to log
// its answer to the first BootNotification, read every `answeredPoll`, before
// it is killed. `program` is the SDK program's own timeout, above the sum of
// the others; `portRetry` the delay between two starts of the second peer.
const reconnectTimeouts = {
  boot: 20_000,
  answered: 10_000,
  answeredPoll: 100,
  lost: 10_000,
  reconnect: 30_000,
  exit: 20_000,
  program: 90_000,
  portRetry: 500,
};

// How many times the second peer is started (so one start and up to 4
// retries) while the first one's port is still taken, `portRetry` apart:
// Docker frees it once the killed container is gone, which `docker wait`
// already waited for, but a host process may also grab it meanwhile.
const portAttempts = 5;

/**
 * Whether a failed `docker run` failed on its published port: the Linux
 * engine says it is allocated, Docker Desktop that ports are not available,
 * and either may pass on the host's « address already in use ».
 */
const portAllocated = (started) =>
  /port is already allocated|address already in use|ports are not available/i.test(started.stderr);

/**
 * Runs the reconnect scenario, where the SDK is a station that reconnects
 * (sdk-station-reconnect.mjs, `reconnect` on): a first peer CSMS (`server`)
 * publishes its port 9000 on the host's loopback, the SDK connects to it and
 * sends the fixture's BootNotification; the harness then kills that peer
 * (`docker kill`, no close frame) and starts a second one, from the same
 * image, on the same host port. The SDK reconnects on its own and sends its
 * BootNotification again, which the fresh peer must receive; the harness
 * then releases it, it closes, and `docker stop` ends the second peer. The
 * first peer's 137 is asserted, never read as a peer exit.
 * Returns the observation classify takes and the evidence records, the
 * peer's tagged with the `instance` they came from. `docker` and `launch`
 * replace the docker CLI and the SDK program in tests, `timeouts` some of
 * reconnectTimeouts.
 */
export async function runReconnectCell(
  cell,
  { image, consumer, raw, created, suffix },
  { docker: run = docker, launch = launchSdk, timeouts: overrides = {} } = {},
) {
  const timeouts = { ...reconnectTimeouts, ...overrides };
  const peerExits = [];
  const records = [];
  const observation = { attempted: true, peerExits, ready: false, timedOut: false };

  const fixture = await run(offline(image, "print-fixture", "--version", cell.version));
  writeFileSync(join(raw, "fixture.json"), fixture.stdout);
  peerExits.push(fixture.code ?? -1);
  const bootPayload = parseJson(fixture.stdout)?.samples?.boot?.payload;
  if (fixture.code !== 0 || bootPayload === undefined) return { observation, records };

  const network = "ocpp-ts-sdk-interop-" + suffix;
  // Recorded before they are created, as in runCsmsCell.
  created.networks.push(network);
  const madeNetwork = await run(["network", "create", network]);
  if (madeNetwork.code !== 0) throw new Error("docker network create: " + madeNetwork.stderr);
  const containers = [1, 2].map((instance) => {
    return "ocpp-ts-sdk-interop-" + cell.id + "-" + suffix + "-" + instance;
  });
  const server = ["server", "--version", cell.version, "--security-profile", String(cell.profile)];
  /** `docker run` of a peer CSMS publishing 9000 at `host`, on the loopback only. */
  const startPeer = (container, host) => {
    const detached = ["run", "-d", "--name", container, "--network", network];
    return run([...detached, "-p", "127.0.0.1:" + host + ":9000", image, ...server]);
  };
  /**
   * Collects the events of a peer, tagged with its instance, its `ready`
   * first. The station retries on the published port while the second peer
   * starts, and that peer accepts a connection before it writes `ready`: its
   * stdout then holds `ready` after the exchange, some runs only (#369). The
   * position of `ready` is no fact of the scenario, the evidence must not
   * vary with it, and the raw output keeps the order as written.
   */
  const collectPeer = async (instance) => {
    const logs = await run(["logs", containers[instance - 1]]);
    writeFileSync(join(raw, "peer-" + instance + ".jsonl"), logs.stdout);
    writeFileSync(join(raw, "peer-" + instance + ".stderr.log"), logs.stderr);
    const events = jsonLines(logs.stdout);
    const isReady = (event) => event?.event === "ready";
    for (const value of [...events.filter(isReady), ...events.filter((event) => !isReady(event))]) {
      records.push({ side: "peer", value: { instance, ...value } });
    }
  };
  /** The exit code of a container, once it ended, or null. */
  const waitFor = async (container) => {
    const waited = await run(["wait", container], { timeoutMs: 30_000 });
    if (waited.timedOut) observation.timedOut = true;
    return waited.timedOut ? null : waitedExit(waited);
  };

  /**
   * Whether a peer logged its `call-answered` to `messageId`, read every
   * `answeredPoll` for at most `answered`.
   */
  const peerAnswered = async (container, messageId) => {
    const deadline = performance.now() + timeouts.answered;
    for (;;) {
      const logs = await run(["logs", container]);
      const answer = jsonLines(logs.stdout).some((event) => {
        return event.event === "call-answered" && event.messageId === messageId;
      });
      if (answer) return true;
      if (performance.now() >= deadline) return false;
      await sleep(timeouts.answeredPoll);
    }
  };

  created.containers.push(containers[0]);
  const started = await startPeer(containers[0], "");
  if (started.code !== 0) throw new Error("docker run: " + started.stderr);
  const readiness = await waitReady(containers[0], run);
  observation.ready = readiness.ready;
  if (!readiness.ready) {
    if (readiness.exitCode !== undefined) peerExits.push(readiness.exitCode);
    await collectPeer(1);
    return { observation, records };
  }
  const port = publishedPort((await run(["port", containers[0], "9000/tcp"])).stdout);
  if (port === undefined) throw new Error("docker port: no host port for 9000/tcp");

  const target = ["--version", cell.version, "--url", "ws://127.0.0.1:" + port + "/ocpp"];
  const boot = ["--boot", JSON.stringify(bootPayload)];
  const bound = ["--timeout-ms", String(timeouts.program)];
  const sdk = launch(consumer, "sdk-station-reconnect.mjs", [...target, ...boot, ...bound], raw);
  observation.sdkLaunched = true;
  const isBoot = (event) => event.event === "call-result" && event.action === "BootNotification";
  /**
   * The first SDK event that matches, or undefined: once the SDK ended
   * without it, whose exit is then the report, or past `ms`, which times the
   * cell out.
   */
  const expect = async (predicate, ms) => {
    const event = await within(sdk.awaitEvent(predicate), ms, undefined);
    if (event === undefined && (await within(sdk.exited, 0, undefined)) === undefined) {
      observation.timedOut = true;
    }
    return event;
  };
  let reported = false;
  try {
    let firstExit = null;
    let secondExit = null;
    let second = false;
    let killed = false;
    const firstBoot = await expect(isBoot, timeouts.boot);
    // Only an Accepted station goes on: sdk-station-reconnect.mjs exits 1 on
    // any other outcome, and the first peer is then stopped below.
    if (firstBoot?.ok === true && firstBoot.response?.status === "Accepted") {
      // The SDK may print its result before the peer logged its answer:
      // killed earlier, the peer would leave the evidence without it.
      const answered = await peerAnswered(containers[0], firstBoot.messageId);
      await run(["kill", containers[0]], { timeoutMs: 30_000 });
      killed = true;
      firstExit = await waitFor(containers[0]);
      await collectPeer(1);
      if (!answered) observation.timedOut = true;
    }
    if (killed && !observation.timedOut) {
      const lost = await expect((event) => event.event === "connection-closed", timeouts.lost);
      if (lost !== undefined) {
        // Recorded before it is created, as the first.
        created.containers.push(containers[1]);
        let restarted = await startPeer(containers[1], port);
        for (let attempt = 1; attempt < portAttempts && portAllocated(restarted); attempt += 1) {
          // The container was created before its port failed: its name is taken.
          await run(["rm", "-f", containers[1]]);
          await sleep(timeouts.portRetry);
          restarted = await startPeer(containers[1], port);
        }
        if (restarted.code !== 0) throw new Error("docker run: " + restarted.stderr);
        second = true;
        const secondReadiness = await waitReady(containers[1], run);
        observation.ready = secondReadiness.ready;
        if (secondReadiness.exitCode !== undefined) peerExits.push(secondReadiness.exitCode);
        const secondBoot = await expect(
          (event) => isBoot(event) && event.messageId !== firstBoot.messageId,
          timeouts.reconnect,
        );
        if (secondBoot !== undefined) sdk.release("close");
      }
    }

    // A station that did not get this far is stopped rather than waited for.
    const ended = observation.timedOut
      ? undefined
      : await within(sdk.exited, timeouts.exit, undefined);
    if (ended === undefined) {
      observation.timedOut = true;
      sdk.child.kill("SIGKILL");
      observation.sdk = await sdk.exited;
    } else {
      observation.sdk = ended;
    }

    // SIGTERM: the server closes its sessions, writes `stopped` and exits 0.
    if (second) {
      await run(["stop", containers[1]], { timeoutMs: 30_000 });
      secondExit = await waitFor(containers[1]);
      await collectPeer(2);
    } else if (firstExit === null) {
      // The first peer was never killed: stopped, its events still collected.
      await run(["stop", containers[0]], { timeoutMs: 30_000 });
      await waitFor(containers[0]);
      await collectPeer(1);
    }

    records.unshift(...sdk.events.map((value) => ({ side: "sdk", value })));
    const peerEvents = records.filter(({ side }) => side === "peer").map(({ value }) => value);
    observation.assertions = reconnectAssertions(cell, {
      sdk: sdk.events,
      peer: peerEvents,
      firstExit,
      secondExit,
    });
    reported = true;
    return { observation, records };
  } finally {
    if (!reported) sdk.child.kill("SIGKILL");
  }
}

// The runner of each SDK role. A cell whose role has none must never be left
// not-tested while the run exits 0: runnerFor throws, and main with it.
const cellRunners = new Map([
  ["csms", runCsmsCell],
  ["station", runStationCell],
]);

// The runner of each scenario (a cell's `scenario`), and the SDK role it runs.
const scenarioRunners = new Map([["reconnect", { sdkRole: "station", runner: runReconnectCell }]]);

/** The runner of a cell's scenario, or of its SDK role; throws when there is none. */
export function runnerFor(cell) {
  // The runners drive Boot/Reset only: a SEND or CALLRESULTERROR cell whose
  // peer declares the feature must stop the run, not pass on that exchange.
  if (cell.feature !== undefined) {
    throw new Error("No runner for the feature " + cell.feature + " (cell " + cell.id + ")");
  }
  // A scenario has its own runner, for one SDK role only.
  if (cell.scenario !== undefined) {
    const scenario = scenarioRunners.get(cell.scenario);
    if (scenario === undefined || scenario.sdkRole !== cell.sdkRole) {
      throw new Error("No runner for the scenario " + cell.scenario + " (cell " + cell.id + ")");
    }
    return scenario.runner;
  }
  const runner = cellRunners.get(cell.sdkRole);
  if (runner === undefined) {
    throw new Error("No runner for the SDK role " + cell.sdkRole + " (cell " + cell.id + ")");
  }
  return runner;
}

/** The peer's `print-capabilities` (docs/CAPABILITIES.md:3-20), or null. */
async function peerCapabilities(image, raw) {
  const printed = await docker(offline(image, "print-capabilities"));
  writeFileSync(join(raw, "capabilities.json"), printed.stdout);
  return printed.code === 0 ? parseJson(printed.stdout) : null;
}

async function main(argv) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  // Docker is checked before anything is created or run.
  const info = await docker(["info", "--format", "{{.ServerVersion}}"]);
  if (info.code !== 0) {
    console.error("Docker is not available: " + info.stderr.trim());
    return 1;
  }
  const out = resolve(options.out);
  mkdirSync(out);
  const pins = JSON.parse(readFileSync(join(root, "docs", "interop", "pins.json"), "utf8"));
  const { sdkSha256, consumers } = prepareConsumers(out, options.runtimes);
  for (const consumer of consumers.values()) {
    for (const program of ["sdk-csms.mjs", "sdk-station.mjs", "sdk-station-reconnect.mjs"]) {
      copyFileSync(
        fileURLToPath(new URL(program, import.meta.url)),
        join(consumer.directory, program),
      );
    }
  }
  // Informational, never committed: it differs between machines and changes
  // with every edit of the SDK's sources.
  writeFileSync(
    join(out, "environment.json"),
    JSON.stringify(
      environment({
        runtimes: options.runtimes,
        docker: info.stdout.trim(),
        images: pins.images,
        sdkSha256,
      }),
      null,
      2,
    ) + "\n",
  );

  const created = { containers: [], networks: [] };
  const outcomes = [];
  const capabilities = new Map();
  try {
    for (const cell of cells.filter(({ runtime }) => options.runtimes.includes(runtime))) {
      const consumer = consumers.get(cell.runtime);
      const raw = join(out, cell.id);
      mkdirSync(raw);
      const image = pins.images[cell.peer];
      if (!capabilities.has(cell.peer)) {
        capabilities.set(cell.peer, await peerCapabilities(image, raw));
      }
      const unattempted = { attempted: false, capabilities: capabilities.get(cell.peer) };
      let verdict = classify(cell, unattempted);
      let records = [];
      // Every cell the peer supports is run: a role with no runner throws.
      if (verdict.status === statuses.notTested) {
        const suffix = process.pid + "-" + randomBytes(3).toString("hex");
        const runCell = runnerFor(cell);
        const run = await runCell(cell, { image, consumer, raw, created, suffix });
        verdict = classify(cell, run.observation);
        records = run.records;
        writeFileSync(join(raw, "assertions.json"), stableStringify(run.observation));
      }
      outcomes.push({ cell, ...verdict, records });
      console.log(cell.id + ": " + verdict.status + " " + verdict.reasons.join("; "));
    }
  } finally {
    for (const container of created.containers) await docker(["rm", "-f", container]);
    for (const network of created.networks) await docker(["network", "rm", network]);
  }

  writeFiles(join(out, "evidence"), evidenceFiles(outcomes, pins));
  const failed = outcomes.some(({ status }) => status === statuses.fail);
  if (options.writeEvidence) {
    if (!publishEvidence(committedEvidence, outcomes, pins, { filtered: options.filtered })) {
      console.error("A cell failed: docs/interop/evidence/sdk/ left untouched.");
      return 1;
    }
    console.log("Evidence written to docs/interop/evidence/sdk/.");
  }
  console.log("Raw outputs and evidence: " + out);
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
