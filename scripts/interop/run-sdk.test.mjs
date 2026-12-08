import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, vi } from "vite-plus/test";
import {
  csmsAssertions,
  evidenceFileName,
  evidenceFiles,
  parseArguments,
  publishEvidence,
  runCsmsCell,
  runnerFor,
  runStationCell,
  stationAssertions,
  waitedExit,
} from "./run-sdk.mjs";
import { cells, classify } from "./scenarios.mjs";

const cMh16 = cells.find(({ id }) => id === "C-mh-16");
const sGo16 = cells.find(({ id }) => id === "S-go-16");

test("takes the run directory, --write-evidence and --runtime, node by default", () => {
  assert.deepEqual(parseArguments(["out"]), { out: "out", writeEvidence: false, runtime: "node" });
  assert.deepEqual(parseArguments(["--write-evidence", "out", "--runtime", "node"]), {
    out: "out",
    writeEvidence: true,
    runtime: "node",
  });
  assert.throws(() => parseArguments([]), /Usage/);
  assert.throws(() => parseArguments(["a", "b"]), /Usage/);
  assert.throws(() => parseArguments(["out", "--verbose"]), /Usage/);
  assert.throws(() => parseArguments(["out", "--runtime"]), /Usage/);
  // A5 adds Bun to the consumer's runtimes; until then only node is accepted.
  assert.throws(() => parseArguments(["out", "--runtime", "bun"]), /runtime/);
});

test("an output directory that already exists is a usage error", () => {
  const existing = mkdtempSync(join(tmpdir(), "ocpp-ts-interop-out-"));
  try {
    assert.throws(() => parseArguments([existing]), /already exists/);
  } finally {
    rmSync(existing, { recursive: true, force: true });
  }
});

const sdkEvents = () => [
  { event: "listening", port: 50123 },
  { event: "connection-opened", identity: "OT-FABRIC-TEST-001", connectionId: "c1" },
  { event: "session-opened", identity: "OT-FABRIC-TEST-001", subprotocol: "ocpp1.6" },
  {
    event: "call-answered",
    action: "BootNotification",
    messageId: "boot-1",
    response: { status: "Accepted" },
  },
  {
    event: "call-result",
    action: "Reset",
    messageId: "reset-1",
    ok: true,
    response: { status: "Accepted" },
  },
  {
    event: "connection-closed",
    identity: "OT-FABRIC-TEST-001",
    code: 1001,
    clean: true,
    initiator: "local",
  },
];

const peerEvents = () => [
  { event: "ready", version: "1.6" },
  { event: "connection-opened", subprotocol: "ocpp1.6" },
  { event: "call-sent", messageId: "boot-1", action: "BootNotification" },
  { event: "call-received", messageId: "reset-1", action: "Reset", payload: { type: "Soft" } },
  { event: "call-answered", messageId: "reset-1", action: "Reset" },
  { event: "connection-closed", code: 1001 },
];

const bootResult = () => ({
  ok: true,
  version: "1.6",
  operation: "BootNotification",
  messageId: "boot-1",
  response: { status: "Accepted" },
});

const failed = (assertions) => assertions.filter(({ ok }) => !ok).map(({ name }) => name);

test("asserts the SDK CSMS cell from both ends", () => {
  const observed = { sdk: sdkEvents(), peer: peerEvents(), boot: bootResult(), peerExit: 1 };
  assert.deepEqual(failed(csmsAssertions(cMh16, observed)), []);

  const otherReset = {
    ...observed,
    peer: peerEvents().map((event) =>
      event.event === "call-received" ? { ...event, messageId: "reset-2" } : event,
    ),
  };
  assert.deepEqual(failed(csmsAssertions(cMh16, otherReset)), ["Reset message ids correlate"]);

  const noReset = { ...observed, peer: peerEvents().filter(({ action }) => action !== "Reset") };
  assert.deepEqual(failed(csmsAssertions(cMh16, noReset)), [
    "Reset message ids correlate",
    "peer emits call-received",
  ]);

  const otherBoot = { ...observed, boot: { ...bootResult(), messageId: "boot-2" } };
  assert.deepEqual(failed(csmsAssertions(cMh16, otherBoot)), [
    "BootNotification message ids correlate",
  ]);

  const rejected = { ...observed, boot: { ...bootResult(), response: { status: "Rejected" } } };
  assert.deepEqual(failed(csmsAssertions(cMh16, rejected)), ["peer BootNotification is Accepted"]);

  const resetRefused = {
    ...observed,
    sdk: sdkEvents().map((event) =>
      event.action === "Reset" ? { ...event, response: { status: "Rejected" } } : event,
    ),
  };
  assert.deepEqual(failed(csmsAssertions(cMh16, resetRefused)), ["SDK Reset result is Accepted"]);

  const otherSubprotocol = {
    ...observed,
    sdk: sdkEvents().map((event) =>
      event.event === "session-opened" ? { ...event, subprotocol: "ocpp2.0.1" } : event,
    ),
  };
  assert.deepEqual(failed(csmsAssertions(cMh16, otherSubprotocol)), [
    "SDK session negotiates ocpp1.6",
  ]);

  const unclosed = {
    ...observed,
    sdk: sdkEvents().filter(({ event }) => event !== "connection-closed"),
    peerExit: 0,
  };
  assert.deepEqual(failed(csmsAssertions(cMh16, unclosed)), [
    "SDK closes the connection first",
    "SDK closes the connection cleanly with 1001",
    "both ends report the same close code",
    "SDK emits connection-closed",
    "peer station exits 1 once the SDK closes the connection",
  ]);

  assert.deepEqual(
    failed(csmsAssertions(cMh16, { sdk: [], peer: [], boot: null, peerExit: null })),
    [
      "peer BootNotification is Accepted",
      "BootNotification message ids correlate",
      "SDK Reset result is Accepted",
      "Reset message ids correlate",
      "SDK session negotiates ocpp1.6",
      "peer session negotiates ocpp1.6",
      "SDK closes the connection first",
      "SDK closes the connection cleanly with 1001",
      "SDK emits connection-opened",
      "SDK emits session-opened",
      "SDK emits connection-closed",
      "peer emits ready",
      "peer emits connection-opened",
      "peer emits call-received",
      "peer emits connection-closed",
      "peer station exits 1 once the SDK closes the connection",
    ],
  );
});

test("a station that closes the connection first fails the cell", () => {
  const observed = { sdk: sdkEvents(), peer: peerEvents(), boot: bootResult(), peerExit: 1 };
  // A station that crashes after answering Reset: the SDK sees the peer's
  // close, and the station still exits 1.
  const crashed = {
    ...observed,
    sdk: sdkEvents().map((event) =>
      event.event === "connection-closed" ? { ...event, code: 1006, initiator: "remote" } : event,
    ),
    peer: peerEvents().filter(({ event }) => event !== "connection-closed"),
  };
  assert.deepEqual(failed(csmsAssertions(cMh16, crashed)), [
    "SDK closes the connection first",
    "SDK closes the connection cleanly with 1001",
    "peer emits connection-closed",
  ]);

  const otherCode = {
    ...observed,
    peer: peerEvents().map((event) =>
      event.event === "connection-closed" ? { ...event, code: 1011 } : event,
    ),
  };
  assert.deepEqual(failed(csmsAssertions(cMh16, otherCode)), [
    "both ends report the same close code",
  ]);

  // A peer that does not report the code is not held to it.
  const noPeerCode = {
    ...observed,
    peer: peerEvents().map((event) =>
      event.event === "connection-closed" ? { event: "connection-closed" } : event,
    ),
  };
  assert.deepEqual(failed(csmsAssertions(cMh16, noPeerCode)), []);
});

test("an abnormal close by the SDK fails the cell", () => {
  const observed = { sdk: sdkEvents(), peer: peerEvents(), boot: bootResult(), peerExit: 1 };
  // The SDK initiates the close, both ends agree on the code, but the
  // connection drops instead of closing normally.
  const dropped = {
    ...observed,
    sdk: sdkEvents().map((event) =>
      event.event === "connection-closed" ? { ...event, code: 1006, clean: false } : event,
    ),
    peer: peerEvents().map((event) =>
      event.event === "connection-closed" ? { ...event, code: 1006 } : event,
    ),
  };
  assert.deepEqual(failed(csmsAssertions(cMh16, dropped)), [
    "SDK closes the connection cleanly with 1001",
  ]);
});

/**
 * A scripted docker: each call answers by its subcommand, from `answers`
 * (a result, or a function of the arguments), and is recorded.
 */
function fakeDocker(answers) {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    const key = args[0] === "network" ? "network " + args[1] : args[0];
    const answer = answers[key] ?? { code: 0, stdout: "", stderr: "" };
    const result = typeof answer === "function" ? answer(args) : answer;
    return { signal: null, stdout: "", stderr: "", timedOut: false, ...result };
  };
  return { run, calls };
}

/** An SDK program that listens at once and ends when killed, or exits on its own. */
function fakeSdk(events = sdkEvents()) {
  let end;
  const exited = new Promise((done) => (end = done));
  const sdk = {
    launched: false,
    killed: false,
    release: () => {},
    exit: (exitCode) => end({ exitCode, signal: null }),
    child: {
      kill: (signal) => {
        sdk.killed = true;
        end({ exitCode: null, signal });
      },
    },
    events,
    listening: Promise.resolve(50123),
    exited,
  };
  return sdk;
}

const fixture = JSON.stringify({ samples: { boot: { payload: { chargePointModel: "m" } } } });

// The probe on no network answers 3 (supported), the fixture prints.
const supported = (args) =>
  args.includes("print-fixture") ? { code: 0, stdout: fixture } : { code: 3 };

async function runCell(answers) {
  const sdk = fakeSdk();
  // Released, the SDK calls Reset, closes and exits.
  sdk.release = () => sdk.exit(0);
  const raw = mkdtempSync(join(tmpdir(), "ocpp-ts-interop-cell-"));
  const docker = fakeDocker({ run: supported, ...answers });
  const created = { containers: [], networks: [] };
  try {
    const context = { image: "peer", consumer: {}, raw, created, suffix: "t" };
    const run = runCsmsCell(cMh16, context, {
      docker: docker.run,
      launch: () => Object.assign(sdk, { launched: true }),
    });
    return { run: await run.then(undefined, (error) => ({ error })), created, docker, sdk };
  } finally {
    rmSync(raw, { recursive: true, force: true });
  }
}

test("records the network before creating it, so a failed create is still removed", async () => {
  const { run, created, sdk } = await runCell({ "network create": { code: 1, stderr: "boom" } });
  assert.match(run.error.message, /network create/);
  assert.deepEqual(created.networks, ["ocpp-ts-sdk-interop-t"]);
  // The network comes before the SDK, which is never launched.
  assert.equal(sdk.launched, false);
});

test("records the container before running it and stops the SDK when docker run fails", async () => {
  const { run, created, sdk } = await runCell({
    run: (args) => (args[1] === "-d" ? { code: 125, stderr: "no such image" } : supported(args)),
  });
  assert.match(run.error.message, /docker run/);
  assert.deepEqual(created.containers, ["ocpp-ts-sdk-interop-C-mh-16-t"]);
  assert.equal(sdk.killed, true);
});

test("a peer exit 5 once the SDK was launched keeps the SDK's report and fails the cell", async () => {
  const { run, sdk } = await runCell({
    run: (args) => (args[1] === "-d" ? { code: 0 } : supported(args)),
    exec: { code: 1 },
    inspect: { code: 0, stdout: "false 5\n" },
    wait: { code: 0, stdout: "5\n" },
  });
  assert.equal(sdk.killed, true);
  assert.deepEqual(run.observation.sdk, { exitCode: null, signal: "SIGKILL" });
  assert.ok(run.records.some(({ side }) => side === "sdk"));
  const verdict = classify(cMh16, run.observation);
  assert.equal(verdict.status, "fail");
  assert.ok(verdict.reasons.includes("peer exited 5 after the SDK was launched"));
});

test("releases the SDK's Reset only once the peer's BootNotification call returned", async () => {
  // The peer must log the result of its BootNotification before it receives
  // Reset, so that its event order is the same in every run.
  const sdk = fakeSdk();
  const raw = mkdtempSync(join(tmpdir(), "ocpp-ts-interop-cell-"));
  const docker = fakeDocker({
    run: (args) => (args[1] === "-d" ? { code: 0 } : supported(args)),
    exec: (args) =>
      args.includes("call")
        ? { code: 0, stdout: JSON.stringify({ ok: true, operation: "BootNotification" }) }
        : { code: 0 },
    wait: { code: 0, stdout: "1\n" },
  });
  // Released, the SDK calls Reset, closes and exits.
  sdk.release = () => {
    docker.calls.push(["<release>"]);
    sdk.child.kill(null);
  };
  try {
    const context = { image: "peer", consumer: {}, raw, created: { containers: [], networks: [] } };
    await runCsmsCell(
      cMh16,
      { ...context, suffix: "t" },
      { docker: docker.run, launch: () => sdk },
    );
  } finally {
    rmSync(raw, { recursive: true, force: true });
  }
  const at = (predicate) => docker.calls.findIndex(predicate);
  const boot = at((args) => args[0] === "exec" && args.includes("BootNotification"));
  const released = at((args) => args[0] === "<release>");
  const waited = at((args) => args[0] === "wait");
  assert.ok(boot >= 0 && boot < released && released < waited, JSON.stringify(docker.calls));
});

test("runs every cell through the runner of its SDK role, and refuses a role with none", () => {
  // A cell whose role has no runner would otherwise stay not-tested, and the
  // run would exit 0 without having tried it.
  for (const cell of cells) assert.equal(typeof runnerFor(cell), "function", cell.id);
  assert.equal(runnerFor(cMh16), runCsmsCell);
  assert.equal(runnerFor(sGo16), runStationCell);
  assert.throws(
    () => runnerFor({ ...sGo16, sdkRole: "relay" }),
    /No runner for the SDK role relay/,
  );
});

const stationId = "OT-FABRIC-TEST-001";

const stationSdkEvents = () => [
  { event: "connection-opened", identity: stationId, connectionId: "c1" },
  { event: "session-opened", identity: stationId, connectionId: "c1", subprotocol: "ocpp1.6" },
  {
    event: "call-result",
    action: "BootNotification",
    messageId: "boot-1",
    ok: true,
    response: { currentTime: "2026-12-05T10:00:00Z", interval: 300, status: "Accepted" },
  },
  { event: "call-received", action: "Reset", messageId: "reset-1", payload: { type: "Soft" } },
  {
    event: "call-answered",
    action: "Reset",
    messageId: "reset-1",
    response: { status: "Accepted" },
  },
  { event: "connection-closed", identity: stationId, code: 1000, clean: true, initiator: "local" },
];

const csmsPeerEvents = () => [
  { event: "ready", version: "1.6", port: 9000 },
  { event: "connection-opened", station: stationId, subprotocol: "ocpp1.6" },
  { event: "call-received", station: stationId, messageId: "boot-1", action: "BootNotification" },
  { event: "call-answered", station: stationId, messageId: "boot-1", action: "BootNotification" },
  { event: "call-sent", station: stationId, messageId: "reset-1", action: "Reset" },
  { event: "call-result", station: stationId, messageId: "reset-1", action: "Reset" },
  { event: "connection-closed", station: stationId, code: 1000 },
  { event: "stopped" },
];

const resetResult = () => ({
  ok: true,
  version: "1.6",
  operation: "Reset",
  messageId: "reset-1",
  response: { status: "Accepted" },
});

test("asserts the SDK station cell from both ends", () => {
  const observed = {
    sdk: stationSdkEvents(),
    peer: csmsPeerEvents(),
    reset: resetResult(),
    peerExit: 0,
  };
  assert.deepEqual(failed(stationAssertions(sGo16, observed)), []);

  const otherBoot = {
    ...observed,
    peer: csmsPeerEvents().map((event) =>
      event.event === "call-received" ? { ...event, messageId: "boot-2" } : event,
    ),
  };
  assert.deepEqual(failed(stationAssertions(sGo16, otherBoot)), [
    "BootNotification message ids correlate",
  ]);

  const bootRejected = {
    ...observed,
    sdk: stationSdkEvents().map((event) =>
      event.action === "BootNotification" ? { ...event, response: { status: "Rejected" } } : event,
    ),
  };
  assert.deepEqual(failed(stationAssertions(sGo16, bootRejected)), [
    "SDK BootNotification is Accepted",
  ]);

  const otherReset = { ...observed, reset: { ...resetResult(), messageId: "reset-2" } };
  assert.deepEqual(failed(stationAssertions(sGo16, otherReset)), ["Reset message ids correlate"]);

  const resetRefused = {
    ...observed,
    reset: { ...resetResult(), response: { status: "Rejected" } },
  };
  assert.deepEqual(failed(stationAssertions(sGo16, resetRefused)), [
    "peer Reset result is Accepted",
  ]);

  const hardReset = {
    ...observed,
    sdk: stationSdkEvents().map((event) =>
      event.event === "call-received" ? { ...event, payload: { type: "Hard" } } : event,
    ),
  };
  assert.deepEqual(failed(stationAssertions(sGo16, hardReset)), ["SDK receives Reset Soft"]);

  const peerClosedFirst = {
    ...observed,
    sdk: stationSdkEvents().map((event) =>
      event.event === "connection-closed" ? { ...event, initiator: "peer" } : event,
    ),
  };
  assert.deepEqual(failed(stationAssertions(sGo16, peerClosedFirst)), [
    "SDK closes the connection first",
  ]);

  // A lost connection (1006, not clean) or another close code must not pass
  // with evidence that differs from the committed clean 1000 close.
  const sdkClose = (fields) => ({
    ...observed,
    sdk: stationSdkEvents().map((event) =>
      event.event === "connection-closed" ? { ...event, ...fields } : event,
    ),
  });
  assert.deepEqual(failed(stationAssertions(sGo16, sdkClose({ code: 1006, clean: false }))), [
    "SDK closes the connection cleanly with 1000",
    "both ends report the same close code",
  ]);
  assert.deepEqual(failed(stationAssertions(sGo16, sdkClose({ clean: false }))), [
    "SDK closes the connection cleanly with 1000",
  ]);
  assert.deepEqual(failed(stationAssertions(sGo16, sdkClose({ code: 1001 }))), [
    "SDK closes the connection cleanly with 1000",
    "both ends report the same close code",
  ]);

  // The ocpp-go CSMS writes `code: null`, an unexposed value
  // (docs/CONTAINER_CONTRACT.md:453-458): it is not held to the SDK's code,
  // while a code it does report is.
  const unexposedCode = (code) => ({
    ...observed,
    peer: csmsPeerEvents().map((event) =>
      event.event === "connection-closed" ? { ...event, code } : event,
    ),
  });
  assert.deepEqual(failed(stationAssertions(sGo16, unexposedCode(null))), []);
  assert.deepEqual(failed(stationAssertions(sGo16, unexposedCode(1011))), [
    "both ends report the same close code",
  ]);

  const killed = {
    ...observed,
    peer: csmsPeerEvents().filter(({ event }) => event !== "stopped"),
    peerExit: 137,
  };
  assert.deepEqual(failed(stationAssertions(sGo16, killed)), [
    "peer emits stopped",
    "peer CSMS exits 0 once stopped",
  ]);

  assert.deepEqual(
    failed(stationAssertions(sGo16, { sdk: [], peer: [], reset: null, peerExit: null })),
    [
      "SDK BootNotification is Accepted",
      "BootNotification message ids correlate",
      "peer Reset result is Accepted",
      "Reset message ids correlate",
      "SDK receives Reset Soft",
      "SDK answers Reset",
      "SDK Reset answer message ids correlate",
      "SDK Reset answer is Accepted",
      "SDK session negotiates ocpp1.6",
      "peer session negotiates ocpp1.6",
      "SDK closes the connection first",
      "SDK closes the connection cleanly with 1000",
      "SDK emits connection-opened",
      "SDK emits session-opened",
      "SDK emits call-received",
      "SDK emits call-answered",
      "SDK emits connection-closed",
      "peer emits ready",
      "peer emits connection-opened",
      "peer emits call-received",
      "peer emits connection-closed",
      "peer emits stopped",
      "peer CSMS exits 0 once stopped",
    ],
  );
});

test("an SDK station that does not answer the received Reset with Accepted fails the cell", () => {
  const observed = {
    sdk: stationSdkEvents(),
    peer: csmsPeerEvents(),
    reset: resetResult(),
    peerExit: 0,
  };
  const resetAnswer = (change) => ({
    ...observed,
    sdk: stationSdkEvents().flatMap((event) =>
      event.event === "call-answered" && event.action === "Reset" ? change(event) : [event],
    ),
  });

  assert.deepEqual(
    failed(
      stationAssertions(
        sGo16,
        resetAnswer(() => []),
      ),
    ),
    [
      "SDK answers Reset",
      "SDK Reset answer message ids correlate",
      "SDK Reset answer is Accepted",
      "SDK emits call-answered",
    ],
  );
  assert.deepEqual(
    failed(
      stationAssertions(
        sGo16,
        resetAnswer((event) => [{ ...event, messageId: "reset-2" }]),
      ),
    ),
    ["SDK Reset answer message ids correlate"],
  );
  assert.deepEqual(
    failed(
      stationAssertions(
        sGo16,
        resetAnswer((event) => [{ ...event, response: { status: "Rejected" } }]),
      ),
    ),
    ["SDK Reset answer is Accepted"],
  );
});

/**
 * An SDK station that reports its BootNotification result once `boot()` is
 * called, and ends when killed; every step is recorded in `calls`.
 */
function fakeStation(calls) {
  const sdk = fakeSdk(stationSdkEvents());
  let onBooted;
  const booted = new Promise((done) => (onBooted = done));
  sdk.boot = () => {
    calls.push(["<booted>"]);
    onBooted(sdk.events[2]);
  };
  // A station whose BootNotification got no answer reports no result and
  // exits 1, and the wait ends empty.
  sdk.fail = () => {
    sdk.events.splice(0, sdk.events.length, ...sdk.events.slice(0, 2));
    sdk.exit(1);
    onBooted(undefined);
  };
  sdk.awaitEvent = () => booted;
  return sdk;
}

const jsonl = (events) => events.map((event) => JSON.stringify(event) + "\n").join("");

/**
 * Runs the SDK station cell against a scripted peer CSMS that answers every
 * step as the ocpp-go server does in a passing run, unless `answers` says
 * otherwise. The SDK answers Reset, then closes and exits 0 once the runner
 * released it, or, with `exits: false`, never ends until it is killed.
 */
async function runStation(answers, { boot = true, exits = true } = {}) {
  const raw = mkdtempSync(join(tmpdir(), "ocpp-ts-interop-cell-"));
  const docker = fakeDocker({
    run: (args) => (args.includes("print-fixture") ? { code: 0, stdout: fixture } : { code: 0 }),
    port: { code: 0, stdout: "127.0.0.1:55001\n" },
    exec: (args) =>
      args.includes("call") ? { code: 0, stdout: JSON.stringify(resetResult()) } : { code: 0 },
    wait: { code: 0, stdout: "0\n" },
    logs: { code: 0, stdout: jsonl(csmsPeerEvents()) },
    ...answers,
  });
  const sdk = fakeStation(docker.calls);
  sdk.release = (line) => {
    docker.calls.push(["<release>", line]);
    if (exits) sdk.exit(0);
  };
  const created = { containers: [], networks: [] };
  let launchArgs;
  const launch = (_consumer, script, args) => {
    docker.calls.push(["<launch>", script]);
    launchArgs = args;
    sdk.launched = true;
    setTimeout(boot ? sdk.boot : sdk.fail, 0);
    return sdk;
  };
  try {
    const context = { image: "peer", consumer: {}, raw, created, suffix: "t" };
    const result = await runStationCell(sGo16, context, { docker: docker.run, launch }).then(
      undefined,
      (error) => ({ error }),
    );
    return { result, created, calls: docker.calls, sdk, launchArgs };
  } finally {
    rmSync(raw, { recursive: true, force: true });
  }
}

test("drives the peer's Reset only once the SDK station's BootNotification was answered", async () => {
  const { result, calls, launchArgs } = await runStation({});
  const at = (predicate) => calls.findIndex(predicate);
  const started = at((args) => args[0] === "run" && args[1] === "-d");
  const port = at((args) => args[0] === "port");
  const launched = at((args) => args[0] === "<launch>");
  const booted = at((args) => args[0] === "<booted>");
  const reset = at((args) => args[0] === "exec" && args.includes("Reset"));
  // The SDK closes only once the peer's Reset call returned: a close as soon
  // as the answer is out races the peer's control socket, whose call then
  // reports connection-lost.
  const released = at((args) => args[0] === "<release>" && args[1] === "close");
  const stopped = at((args) => args[0] === "stop");
  const waited = at((args) => args[0] === "wait");
  const order = [started, port, launched, booted, reset, released, stopped, waited];
  assert.ok(
    order.every((index, i) => index >= 0 && (i === 0 || order[i - 1] < index)),
    JSON.stringify(calls),
  );

  // The peer CSMS publishes 9000 on the loopback only, at profile 0.
  const detached = calls[started];
  assert.deepEqual(detached.slice(detached.indexOf("-p"), detached.indexOf("-p") + 2), [
    "-p",
    "127.0.0.1::9000",
  ]);
  assert.deepEqual(detached.slice(-5), ["server", "--version", "1.6", "--security-profile", "0"]);
  assert.deepEqual(calls[reset].slice(-6), [
    "call",
    "--station",
    stationId,
    "Reset",
    "--payload",
    JSON.stringify({ type: "Soft" }),
  ]);
  // The SDK reaches the published port, and sends the fixture's boot payload.
  assert.equal(launchArgs[launchArgs.indexOf("--url") + 1], "ws://127.0.0.1:55001/ocpp");
  assert.deepEqual(JSON.parse(launchArgs[launchArgs.indexOf("--boot") + 1]), {
    chargePointModel: "m",
  });
  // SIGTERM through docker stop: the server writes stopped and exits 0.
  assert.equal(result.observation.ready, true);
  assert.equal(result.observation.sdkLaunched, true);
  assert.deepEqual(result.observation.sdk, { exitCode: 0, signal: null });
  assert.ok(result.records.some(({ side, value }) => side === "peer" && value.result));
  assert.ok(result.records.some(({ side, value }) => side === "peer" && value.event === "stopped"));
  assert.deepEqual(classify(sGo16, result.observation), { status: "pass", reasons: [] });
});

test("never drives Reset when the SDK station's BootNotification is not answered", async () => {
  const { result, calls } = await runStation({}, { boot: false });
  assert.ok(!calls.some((args) => args[0] === "exec" && args.includes("Reset")));
  // The peer is still stopped and its events collected.
  assert.ok(calls.some((args) => args[0] === "stop"));
  const verdict = classify(sGo16, result.observation);
  assert.equal(verdict.status, "fail");
  assert.ok(verdict.reasons.includes("SDK exited 1"), verdict.reasons.join("; "));
  for (const name of ["SDK BootNotification is Accepted", "peer Reset result is Accepted"]) {
    assert.ok(verdict.reasons.includes("assertion failed: " + name), verdict.reasons.join("; "));
  }
});

test("an SDK station that never exits is killed, and the cell fails as timed out", async () => {
  vi.useFakeTimers();
  try {
    const running = runStation({}, { exits: false });
    // The runner waits 20 s at most for the boot, 40 s for the SDK's end.
    await vi.advanceTimersByTimeAsync(61_000);
    const { result, sdk } = await running;
    assert.equal(sdk.killed, true);
    assert.deepEqual(result.observation.sdk, { exitCode: null, signal: "SIGKILL" });
    assert.deepEqual(classify(sGo16, result.observation).reasons, [
      "timed out",
      "SDK exited SIGKILL",
    ]);
  } finally {
    vi.useRealTimers();
  }
});

test("a Reset the peer CSMS fails to call fails the cell with the peer's exit", async () => {
  const failing = (answer) => ({
    exec: (args) => (args.includes("call") ? answer : { code: 0 }),
  });
  const refused = await runStation(failing({ code: 1, stdout: "" }));
  const lost = await runStation(failing({ code: null, timedOut: true }));
  // Whatever the call's result, the SDK is released once it returned.
  for (const { calls } of [refused, lost]) {
    const reset = calls.findIndex((args) => args[0] === "exec" && args.includes("Reset"));
    const released = calls.findIndex((args) => args[0] === "<release>");
    assert.ok(reset >= 0 && reset < released, JSON.stringify(calls));
  }
  const resetAssertions = [
    "assertion failed: peer Reset result is Accepted",
    "assertion failed: Reset message ids correlate",
  ];
  assert.deepEqual(classify(sGo16, refused.result.observation).reasons, [
    "peer exited 1",
    ...resetAssertions,
  ]);
  // A call that times out has no exit code: the runner records -1.
  assert.deepEqual(classify(sGo16, lost.result.observation).reasons, [
    "peer exited -1",
    ...resetAssertions,
  ]);
});

test("a docker wait that times out fails the station cell as timed out", async () => {
  const { result } = await runStation({ wait: { code: null, stdout: "", timedOut: true } });
  assert.deepEqual(classify(sGo16, result.observation).reasons, [
    "timed out",
    "assertion failed: peer CSMS exits 0 once stopped",
  ]);
});

test("a docker wait that fails gives no peer exit, so the station cell fails", async () => {
  const { result } = await runStation({
    wait: { code: 1, stdout: "", stderr: "no such container" },
  });
  assert.deepEqual(classify(sGo16, result.observation).reasons, [
    "assertion failed: peer CSMS exits 0 once stopped",
  ]);
});

test("a docker wait that fails gives no peer exit, so the CSMS cell fails", async () => {
  const { run } = await runCell({
    run: (args) => (args[1] === "-d" ? { code: 0 } : supported(args)),
    wait: { code: 1, stdout: "", stderr: "no such container" },
  });
  const assertion = run.observation.assertions.find(({ name }) => name.startsWith("peer station"));
  assert.equal(assertion.ok, false);
});

test("reads a peer's exit only from a docker wait that succeeded and printed a number", () => {
  assert.equal(waitedExit({ code: 0, stdout: "0\n", timedOut: false }), 0);
  assert.equal(waitedExit({ code: 0, stdout: "137\n", timedOut: false }), 137);
  assert.equal(waitedExit({ code: 1, stdout: "", timedOut: false }), null);
  assert.equal(waitedExit({ code: 1, stdout: "0\n", timedOut: false }), null);
  assert.equal(waitedExit({ code: 0, stdout: "", timedOut: false }), null);
  assert.equal(waitedExit({ code: 0, stdout: "-1\n", timedOut: false }), null);
  assert.equal(waitedExit({ code: 0, stdout: "1 2\n", timedOut: false }), null);
  assert.equal(waitedExit({ code: null, stdout: "", timedOut: true }), null);
});

test("a peer CSMS exit 5 at readiness is unsupported by the peer and launches no SDK", async () => {
  const { result, sdk } = await runStation({
    exec: { code: 1 },
    inspect: { code: 0, stdout: "false 5\n" },
  });
  assert.equal(sdk.launched, false);
  assert.equal(result.observation.sdkLaunched, undefined);
  assert.equal(classify(sGo16, result.observation).status, "unsupported-by-peer");
});

test("records the peer CSMS before running it, and launches no SDK when docker run fails", async () => {
  const { result, created, sdk } = await runStation({
    run: (args) =>
      args[1] === "-d"
        ? { code: 125, stderr: "no such image" }
        : { code: 0, stdout: args.includes("print-fixture") ? fixture : "" },
  });
  assert.match(result.error.message, /docker run/);
  assert.deepEqual(created.networks, ["ocpp-ts-sdk-interop-t"]);
  assert.deepEqual(created.containers, ["ocpp-ts-sdk-interop-S-go-16-t"]);
  assert.equal(sdk.launched, false);
});

const outcome = (status) => ({
  cell: cMh16,
  status,
  reasons: status === "pass" ? [] : ["timed out"],
  records: [
    { side: "sdk", value: { event: "listening", port: 50123 } },
    { side: "peer", value: { event: "ready", time: "2026-12-05T10:00:00Z" } },
  ],
});

const pins = {
  version: "v0.10.1",
  commit: "07f33a0c8a3d944a041a90cfc9a2889fafa5485a",
  contract: "0.8",
  images: { mobilityhouse: "ghcr.io/otfabric/ocpp-interop-mobilityhouse@sha256:8c71" },
};

test("names one evidence file per cell after its version and id", () => {
  assert.equal(evidenceFileName(cMh16), "16-C-mh-16.json");
});

test("writes a summary and one normalised file per cell, with no volatile value", () => {
  const files = evidenceFiles([outcome("pass")], pins);
  assert.deepEqual([...files.keys()], ["summary.json", "16-C-mh-16.json"]);
  const summary = JSON.parse(files.get("summary.json"));
  assert.deepEqual(summary, {
    interop: { commit: pins.commit, contract: "0.8", version: "v0.10.1" },
    cells: [{ id: "C-mh-16", status: "pass", reasons: [], evidence: "16-C-mh-16.json" }],
    peers: { mobilityhouse: pins.images.mobilityhouse },
  });
  const cell = files.get("16-C-mh-16.json");
  assert.ok(cell.endsWith("}\n"));
  assert.doesNotMatch(cell, /50123|2026-12-05/);
  assert.deepEqual(evidenceFiles([outcome("pass")], pins), files);
});

test("publishes the evidence only when no cell failed, and leaves the directory alone otherwise", () => {
  const directory = mkdtempSync(join(tmpdir(), "ocpp-ts-interop-evidence-"));
  try {
    writeFileSync(join(directory, "16-stale.json"), "{}\n");
    const refused = publishEvidence(directory, [outcome("fail")], pins);
    assert.equal(refused, false);
    assert.deepEqual(readdirSync(directory), ["16-stale.json"]);

    assert.equal(publishEvidence(directory, [outcome("pass")], pins), true);
    assert.deepEqual(readdirSync(directory).toSorted(), ["16-C-mh-16.json", "summary.json"]);
    assert.equal(
      readFileSync(join(directory, "summary.json"), "utf8"),
      evidenceFiles([outcome("pass")], pins).get("summary.json"),
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
