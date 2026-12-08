import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vite-plus/test";
import {
  csmsAssertions,
  evidenceFileName,
  evidenceFiles,
  parseArguments,
  publishEvidence,
  runCsmsCell,
} from "./run-sdk.mjs";
import { cells, classify } from "./scenarios.mjs";

const [cMh16] = cells;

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

/** An SDK program that listens at once and ends when killed. */
function fakeSdk(events = sdkEvents()) {
  let end;
  const exited = new Promise((done) => (end = done));
  const sdk = {
    launched: false,
    killed: false,
    release: () => {},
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
