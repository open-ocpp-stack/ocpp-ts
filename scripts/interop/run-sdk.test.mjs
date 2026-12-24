import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, vi } from "vite-plus/test";
import {
  csmsAssertions,
  environment,
  evidenceFileName,
  evidenceFiles,
  parseArguments,
  publishEvidence,
  reconnectAssertions,
  runCsmsCell,
  runnerFor,
  runReconnectCell,
  runStationCell,
  runtimes,
  stationAssertions,
  waitedExit,
} from "./run-sdk.mjs";
import { cells, classify, upstreamDefects } from "./scenarios.mjs";

const cell = (id) => cells.find((entry) => entry.id === id);
const cMh16 = cell("C-mh-16");
const sGo16 = cell("S-go-16");
const cGo201 = cell("C-go-201");

// The Reset type of each edition: `Soft` on 1.6 (the M0 baseline's), the
// fixture's `resetImmediate` on 2.0.1 and 2.1.
const csmsEditions = [
  { cell: cMh16, version: "1.6", reset: "Soft" },
  { cell: cell("C-mh-201"), version: "2.0.1", reset: "Immediate" },
  { cell: cell("C-mh-21"), version: "2.1", reset: "Immediate" },
];
const stationEditions = [
  { cell: sGo16, version: "1.6", reset: "Soft" },
  { cell: cell("S-go-201"), version: "2.0.1", reset: "Immediate" },
  { cell: cell("S-mh-21"), version: "2.1", reset: "Immediate" },
];

test("takes the run directory, --write-evidence and --runtime, every runtime by default", () => {
  assert.deepEqual(parseArguments(["out"]), {
    out: "out",
    writeEvidence: false,
    runtimes: ["node", "bun"],
    filtered: false,
  });
  assert.deepEqual(parseArguments(["--write-evidence", "out", "--runtime", "node"]), {
    out: "out",
    writeEvidence: true,
    runtimes: ["node"],
    filtered: true,
  });
  assert.deepEqual(parseArguments(["out", "--runtime", "bun"]).runtimes, ["bun"]);
  assert.throws(() => parseArguments([]), /Usage/);
  assert.throws(() => parseArguments(["a", "b"]), /Usage/);
  assert.throws(() => parseArguments(["out", "--verbose"]), /Usage/);
  assert.throws(() => parseArguments(["out", "--runtime"]), /Usage/);
  assert.throws(() => parseArguments(["out", "--runtime", "deno"]), /runtime/);
  assert.throws(() => parseArguments(["out", "--runtime", "node", "--runtime", "bun"]), /Usage/);
  assert.throws(() => parseArguments(["out", "--runtime", "node", "--runtime", "node"]), /Usage/);
});

test("records the version of each runtime run in environment.json", () => {
  const images = { mobilityhouse: "ghcr.io/otfabric/ocpp-interop-mobilityhouse@sha256:8c71" };
  assert.deepEqual(
    environment({ runtimes: ["node"], docker: "29.9.3", images, sdkSha256: "ab12" }),
    { runtimes: { node: process.version }, docker: "29.9.3", images, sdkSha256: "ab12" },
  );
});

test("an output directory that already exists is a usage error", () => {
  const existing = mkdtempSync(join(tmpdir(), "ocpp-ts-interop-out-"));
  try {
    assert.throws(() => parseArguments([existing]), /already exists/);
  } finally {
    rmSync(existing, { recursive: true, force: true });
  }
});

// The first line of each SDK program: the runtime it observed and the
// transport it picked for it (sdk-csms.mjs, sdk-station.mjs).
const transports = {
  csms: { node: "wsServerAdapter", bun: "bunServerAdapter" },
  station: { node: "wsClient", bun: "globalClient" },
};
const runtimeRecord = (role, runtime = "node") => ({
  event: "runtime",
  runtime,
  transport: transports[role][runtime],
});

const sdkEvents = (version = "1.6", runtime = "node") => [
  runtimeRecord("csms", runtime),
  { event: "listening", port: 50123 },
  { event: "connection-opened", identity: "OT-FABRIC-TEST-001", connectionId: "c1" },
  { event: "session-opened", identity: "OT-FABRIC-TEST-001", subprotocol: "ocpp" + version },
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

const peerEvents = (version = "1.6", reset = "Soft") => [
  { event: "ready", version },
  { event: "connection-opened", subprotocol: "ocpp" + version },
  { event: "call-sent", messageId: "boot-1", action: "BootNotification" },
  { event: "call-received", messageId: "reset-1", action: "Reset", payload: { type: reset } },
  {
    event: "call-answered",
    messageId: "reset-1",
    action: "Reset",
    payload: { status: "Accepted" },
  },
  { event: "connection-closed", code: 1001 },
];

const bootResult = (version = "1.6") => ({
  ok: true,
  version,
  operation: "BootNotification",
  messageId: "boot-1",
  response: { status: "Accepted" },
});

const failed = (assertions) => assertions.filter(({ ok }) => !ok).map(({ name }) => name);

test.each(csmsEditions)(
  "asserts the SDK CSMS cell from both ends ($version)",
  ({ cell: edition, version, reset }) => {
    const sdk = () => sdkEvents(version);
    const peer = () => peerEvents(version, reset);
    const boot = () => bootResult(version);
    const observed = { sdk: sdk(), peer: peer(), boot: boot(), peerExit: 1 };
    const assertFailed = (changed, names) =>
      assert.deepEqual(failed(csmsAssertions(edition, { ...observed, ...changed })), names);
    assertFailed({}, []);

    const peerReset = (fields) =>
      peer().map((event) => (event.event === "call-received" ? { ...event, ...fields } : event));
    assertFailed({ peer: peerReset({ messageId: "reset-2" }) }, ["Reset message ids correlate"]);
    assertFailed({ peer: peerReset({ payload: { type: "Other" } }) }, [
      "peer receives Reset " + reset,
    ]);
    assertFailed({ peer: peer().filter(({ action }) => action !== "Reset") }, [
      "Reset message ids correlate",
      "peer receives Reset " + reset,
      "peer emits call-received",
    ]);
    assertFailed({ boot: { ...boot(), messageId: "boot-2" } }, [
      "BootNotification message ids correlate",
    ]);
    assertFailed({ boot: { ...boot(), response: { status: "Rejected" } } }, [
      "peer BootNotification is Accepted",
    ]);
    assertFailed({ boot: { ...boot(), version: "9" } }, ["peer BootNotification is Accepted"]);
    // Only the ocpp-go station is tolerated a `subprotocol: null`: the
    // mobilityhouse station must report the one it negotiated.
    const peerSubprotocol = (value) =>
      peer().map((event) =>
        event.event === "connection-opened" ? { ...event, subprotocol: value } : event,
      );
    assertFailed({ peer: peerSubprotocol(null) }, ["peer session negotiates ocpp" + version]);
    assertFailed({ peer: peerSubprotocol("ocpp9") }, ["peer session negotiates ocpp" + version]);
    assertFailed(
      {
        sdk: sdk().map((event) =>
          event.action === "Reset" ? { ...event, response: { status: "Rejected" } } : event,
        ),
      },
      ["SDK Reset result is Accepted"],
    );
    assertFailed(
      {
        sdk: sdk().map((event) =>
          event.event === "session-opened" ? { ...event, subprotocol: "ocpp9" } : event,
        ),
      },
      ["SDK session negotiates ocpp" + version],
    );
    assertFailed({ sdk: sdk().filter(({ event }) => event !== "connection-closed"), peerExit: 0 }, [
      "SDK closes the connection first",
      "SDK closes the connection cleanly with 1001",
      "both ends report the same close code",
      "SDK emits connection-closed",
      "peer station exits 1 once the SDK closes the connection",
    ]);

    assertFailed({ sdk: [], peer: [], boot: null, peerExit: null }, [
      "SDK runs under node through wsServerAdapter",
      "peer BootNotification is Accepted",
      "BootNotification message ids correlate",
      "SDK Reset result is Accepted",
      "Reset message ids correlate",
      "peer receives Reset " + reset,
      "SDK session negotiates ocpp" + version,
      "peer session negotiates ocpp" + version,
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
    ]);
  },
);

/**
 * A C-go-201 run: the ocpp-go station answers Reset with `statusInfo: null`
 * (ocpp-interop docs/COMPATIBILITY.md:300), and the SDK refuses that answer.
 */
const statusInfoNull = ({ peerPayload, sdkResult } = {}) => ({
  sdk: sdkEvents("2.0.1").map((event) =>
    event.action === "Reset" && event.event === "call-result"
      ? {
          event: "call-result",
          action: "Reset",
          messageId: "reset-1",
          ok: false,
          error: "invalid-response",
          ...sdkResult,
        }
      : event,
  ),
  peer: peerEvents("2.0.1", "Immediate").map((event) =>
    event.event === "call-answered"
      ? { ...event, payload: peerPayload ?? { status: "Accepted", statusInfo: null } }
      : event,
  ),
  boot: bootResult("2.0.1"),
  peerExit: 1,
});

test("classifies C-go-201 as known-upstream-defect only while it shows the statusInfo null defect", () => {
  const verdict = (observed) =>
    classify(cGo201, {
      attempted: true,
      peerExits: [0, 0],
      ready: true,
      timedOut: false,
      sdkLaunched: true,
      sdk: { exitCode: 0, signal: null },
      assertions: csmsAssertions(cGo201, observed),
    });
  const shown = verdict(statusInfoNull());
  assert.equal(shown.status, "known-upstream-defect", shown.reasons.join("; "));
  assert.match(shown.reasons[0], /COMPATIBILITY\.md:300/);
  assert.deepEqual(shown.reasons.slice(1), ["SDK Reset result is Accepted"]);

  // Upstream fixed: the station answers without the null, the SDK accepts it.
  const fixed = verdict(
    statusInfoNull({
      peerPayload: { status: "Accepted" },
      sdkResult: { ok: true, response: { status: "Accepted" }, error: undefined },
    }),
  );
  assert.equal(fixed.status, "fail");
  assert.ok(fixed.reasons.includes("assertion failed: peer Reset answer carries statusInfo null"));
  // The SDK accepts the null: the SDK changed, not the peer.
  const accepting = verdict(
    statusInfoNull({ sdkResult: { ok: true, response: { status: "Accepted" }, error: undefined } }),
  );
  assert.equal(accepting.status, "fail");
  assert.deepEqual(accepting.reasons, [
    "assertion failed: SDK refuses the Reset answer as invalid-response",
  ]);
  // The null must be on the answer to the SDK's own Reset.
  const otherCall = statusInfoNull();
  otherCall.peer = otherCall.peer.map((event) =>
    event.event === "call-answered" ? { ...event, messageId: "reset-2" } : event,
  );
  assert.equal(verdict(otherCall).status, "fail");
  // Any other failure still wins over the defect.
  assert.equal(verdict({ ...statusInfoNull(), peerExit: 0 }).status, "fail");
});

test("tolerates the ocpp-go station's null subprotocol, and only a null one", () => {
  const withSubprotocol = (value) => {
    const observed = statusInfoNull();
    observed.peer = observed.peer.map((event) =>
      event.event === "connection-opened" ? { ...event, subprotocol: value } : event,
    );
    return failed(csmsAssertions(cGo201, observed));
  };
  // The run recorded in docs/interop/evidence/sdk/201-C-go-201.json.
  assert.deepEqual(withSubprotocol(null), ["SDK Reset result is Accepted"]);
  assert.deepEqual(withSubprotocol("ocpp1.6"), [
    "SDK Reset result is Accepted",
    "peer session negotiates ocpp2.0.1",
  ]);
});

test("a C-mh cell whose SDK Reset result is not Accepted is a failure", () => {
  const observed = {
    sdk: sdkEvents().map((event) =>
      event.action === "Reset" ? { ...event, response: { status: "Rejected" } } : event,
    ),
    peer: peerEvents(),
    boot: bootResult(),
    peerExit: 1,
  };
  const verdict = classify(cMh16, {
    attempted: true,
    peerExits: [0, 0],
    ready: true,
    timedOut: false,
    sdkLaunched: true,
    sdk: { exitCode: 0, signal: null },
    assertions: csmsAssertions(cMh16, observed),
  });
  assert.equal(verdict.status, "fail");
  assert.deepEqual(verdict.reasons, ["assertion failed: SDK Reset result is Accepted"]);
});

test("every listed upstream defect names assertions its cell makes", () => {
  const builders = { csms: csmsAssertions, station: stationAssertions };
  for (const defect of upstreamDefects) {
    const defectCell = cell(defect.cell);
    const names = builders[defectCell.sdkRole](defectCell, {
      sdk: [],
      peer: [],
      boot: null,
      reset: null,
      peerExit: null,
    }).map(({ name }) => name);
    for (const name of [...defect.explains, ...defect.reproduces]) {
      assert.ok(names.includes(name), defect.cell + ": " + name);
    }
  }
  // A cell with no listed defect makes no defect assertion.
  const names = csmsAssertions(cMh16, { sdk: [], peer: [], boot: null, peerExit: null });
  assert.ok(!names.some(({ name }) => name.includes("statusInfo")));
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

// Under Bun, the SDK CSMS serves through Bun.serve and the SDK station
// connects through the global WebSocket: the runs report the close codes of
// Node (docs/websocket.md, Close codes), 1001 from the listener and 1000
// from the station, both clean and initiated by the SDK, so the Bun cells
// take the same assertions, and an abnormal close fails them too.
test("asserts the Bun cells' clean closes, and fails them on an abnormal one", () => {
  const bunCsms = cell("C-mh-16-bun");
  const bunStation = cell("S-go-16-bun");
  const csms = {
    sdk: sdkEvents("1.6", "bun"),
    peer: peerEvents(),
    boot: bootResult(),
    peerExit: 1,
  };
  // The ocpp-go CSMS reports no close code (null).
  const station = {
    sdk: stationSdkEvents("1.6", "Soft", "bun"),
    peer: csmsPeerEvents().map((event) =>
      event.event === "connection-closed" ? { ...event, code: null } : event,
    ),
    reset: resetResult(),
    peerExit: 0,
  };
  assert.deepEqual(failed(csmsAssertions(bunCsms, csms)), []);
  assert.deepEqual(failed(stationAssertions(bunStation, station)), []);

  const dropped = (observed) => ({
    ...observed,
    sdk: observed.sdk.map((event) =>
      event.event === "connection-closed" ? { ...event, code: 1006, clean: false } : event,
    ),
  });
  assert.deepEqual(failed(csmsAssertions(bunCsms, dropped(csms))), [
    "SDK closes the connection cleanly with 1001",
    "both ends report the same close code",
  ]);
  assert.deepEqual(failed(stationAssertions(bunStation, dropped(station))), [
    "SDK closes the connection cleanly with 1000",
  ]);
});

// Each SDK program prints, first, the runtime it observed and the transport
// it picked: nothing else in a cell's evidence tells a Bun run from a Node
// one, since the cell's id and runtime come from its static definition.
test("fails a cell whose SDK program did not first report the cell's runtime and transport", () => {
  const csms = (sdk) => ({
    sdk,
    peer: peerEvents(),
    boot: bootResult(),
    peerExit: 1,
  });
  const station = (sdk) => ({
    sdk,
    peer: csmsPeerEvents().map((event) =>
      event.event === "connection-closed" ? { ...event, code: null } : event,
    ),
    reset: resetResult(),
    peerExit: 0,
  });
  const csmsEvents = (record) => [record, ...sdkEvents().slice(1)];
  const stationEvents = (record) => [record, ...stationSdkEvents().slice(1)];
  const withoutRecord = (events) => events.slice(1);
  const bunCsms = cell("C-mh-16-bun");
  const bunStation = cell("S-go-16-bun");

  // The matching record passes, in both roles and both runtimes.
  assert.deepEqual(failed(csmsAssertions(cMh16, csms(sdkEvents()))), []);
  assert.deepEqual(failed(csmsAssertions(bunCsms, csms(sdkEvents("1.6", "bun")))), []);
  assert.deepEqual(failed(stationAssertions(sGo16, station(stationSdkEvents()))), []);
  assert.deepEqual(
    failed(stationAssertions(bunStation, station(stationSdkEvents("1.6", "Soft", "bun")))),
    [],
  );

  // A Bun cell that ran under Node, or whose program printed no record.
  const bunCsmsFailed = ["SDK runs under bun through bunServerAdapter"];
  assert.deepEqual(failed(csmsAssertions(bunCsms, csms(sdkEvents()))), bunCsmsFailed);
  assert.deepEqual(
    failed(csmsAssertions(bunCsms, csms(withoutRecord(sdkEvents("1.6", "bun"))))),
    bunCsmsFailed,
  );
  const bunStationFailed = ["SDK runs under bun through globalClient"];
  assert.deepEqual(
    failed(stationAssertions(bunStation, station(stationSdkEvents()))),
    bunStationFailed,
  );
  assert.deepEqual(
    failed(
      stationAssertions(bunStation, station(withoutRecord(stationSdkEvents("1.6", "Soft", "bun")))),
    ),
    bunStationFailed,
  );

  // A Node cell that ran under Bun.
  assert.deepEqual(failed(csmsAssertions(cMh16, csms(sdkEvents("1.6", "bun")))), [
    "SDK runs under node through wsServerAdapter",
  ]);
  assert.deepEqual(
    failed(stationAssertions(sGo16, station(stationSdkEvents("1.6", "Soft", "bun")))),
    ["SDK runs under node through wsClient"],
  );

  // The right runtime through another transport, or a record that is not
  // the program's first line.
  assert.deepEqual(
    failed(
      csmsAssertions(
        cMh16,
        csms(csmsEvents({ ...runtimeRecord("csms"), transport: "bunServerAdapter" })),
      ),
    ),
    ["SDK runs under node through wsServerAdapter"],
  );
  assert.deepEqual(
    failed(
      stationAssertions(
        sGo16,
        station(stationEvents({ ...runtimeRecord("station"), transport: "globalClient" })),
      ),
    ),
    ["SDK runs under node through wsClient"],
  );
  const [record, ...rest] = sdkEvents();
  assert.deepEqual(failed(csmsAssertions(cMh16, csms([...rest, record]))), [
    "SDK runs under node through wsServerAdapter",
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

test.each(csmsEditions)(
  "releases the SDK's Reset only once the peer's BootNotification call returned ($version)",
  async ({ cell: edition, version }) => {
    // The peer must log the result of its BootNotification before it receives
    // Reset, so that its event order is the same in every run.
    const sdk = fakeSdk(sdkEvents(version));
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
    let launchArgs;
    const launch = (_consumer, _script, args) => {
      launchArgs = args;
      return sdk;
    };
    try {
      const context = {
        image: "peer",
        consumer: {},
        raw,
        created: { containers: [], networks: [] },
      };
      await runCsmsCell(edition, { ...context, suffix: "t" }, { docker: docker.run, launch });
    } finally {
      rmSync(raw, { recursive: true, force: true });
    }
    const at = (predicate) => docker.calls.findIndex(predicate);
    const boot = at((args) => args[0] === "exec" && args.includes("BootNotification"));
    const released = at((args) => args[0] === "<release>");
    const waited = at((args) => args[0] === "wait");
    assert.ok(boot >= 0 && boot < released && released < waited, JSON.stringify(docker.calls));

    // The SDK, the peer's fixture and the peer's client all run the cell's edition.
    assert.equal(launchArgs[launchArgs.indexOf("--version") + 1], version);
    const fixtureCall = docker.calls.find((args) => args.includes("print-fixture"));
    assert.deepEqual(fixtureCall.slice(fixtureCall.indexOf("print-fixture")), [
      "print-fixture",
      "--version",
      version,
    ]);
    const detached = docker.calls.find((args) => args[0] === "run" && args[1] === "-d");
    const client = detached.slice(detached.indexOf("client"));
    assert.deepEqual(client.slice(0, 4), ["client", "run", "--version", version]);
  },
);

test("runs every cell through the runner of its SDK role, and refuses a role with none", () => {
  // A cell whose role has no runner would otherwise stay not-tested, and the
  // run would exit 0 without having tried it.
  for (const cell of cells.filter(({ feature }) => feature === undefined)) {
    assert.equal(typeof runnerFor(cell), "function", cell.id);
  }
  assert.equal(runnerFor(cMh16), runCsmsCell);
  assert.equal(runnerFor(sGo16), runStationCell);
  assert.throws(
    () => runnerFor({ ...sGo16, sdkRole: "relay" }),
    /No runner for the SDK role relay/,
  );
});

test("refuses to run a SEND or CALLRESULTERROR cell, which no runner drives", () => {
  // A peer that declared the feature would leave such a cell not-tested: it
  // must stop the run, never reach the Boot/Reset runner and pass.
  const featureCells = cells.filter(({ feature }) => feature !== undefined);
  assert.notEqual(featureCells.length, 0);
  for (const cell of [...featureCells, { ...sGo16, feature: "send" }]) {
    assert.throws(() => runnerFor(cell), /No runner for the feature/, cell.id);
  }
});

const stationId = "OT-FABRIC-TEST-001";

const stationSdkEvents = (version = "1.6", reset = "Soft", runtime = "node") => [
  runtimeRecord("station", runtime),
  { event: "connection-opened", identity: stationId, connectionId: "c1" },
  {
    event: "session-opened",
    identity: stationId,
    connectionId: "c1",
    subprotocol: "ocpp" + version,
  },
  {
    event: "call-result",
    action: "BootNotification",
    messageId: "boot-1",
    ok: true,
    response: { currentTime: "2026-12-05T10:00:00Z", interval: 300, status: "Accepted" },
  },
  { event: "call-received", action: "Reset", messageId: "reset-1", payload: { type: reset } },
  {
    event: "call-answered",
    action: "Reset",
    messageId: "reset-1",
    response: { status: "Accepted" },
  },
  { event: "connection-closed", identity: stationId, code: 1000, clean: true, initiator: "local" },
];

const csmsPeerEvents = (version = "1.6") => [
  { event: "ready", version, port: 9000 },
  { event: "connection-opened", station: stationId, subprotocol: "ocpp" + version },
  { event: "call-received", station: stationId, messageId: "boot-1", action: "BootNotification" },
  { event: "call-answered", station: stationId, messageId: "boot-1", action: "BootNotification" },
  { event: "call-sent", station: stationId, messageId: "reset-1", action: "Reset" },
  { event: "call-result", station: stationId, messageId: "reset-1", action: "Reset" },
  { event: "connection-closed", station: stationId, code: 1000 },
  { event: "stopped" },
];

const resetResult = (version = "1.6") => ({
  ok: true,
  version,
  operation: "Reset",
  messageId: "reset-1",
  response: { status: "Accepted" },
});

test.each(stationEditions)(
  "asserts the SDK station cell from both ends ($version)",
  ({ cell: edition, version, reset }) => {
    const sdkOf = () => stationSdkEvents(version, reset);
    const peerOf = () => csmsPeerEvents(version);
    const resetOf = () => resetResult(version);
    const observed = {
      sdk: sdkOf(),
      peer: peerOf(),
      reset: resetOf(),
      peerExit: 0,
    };
    assert.deepEqual(failed(stationAssertions(edition, observed)), []);

    const otherBoot = {
      ...observed,
      peer: peerOf().map((event) =>
        event.event === "call-received" ? { ...event, messageId: "boot-2" } : event,
      ),
    };
    assert.deepEqual(failed(stationAssertions(edition, otherBoot)), [
      "BootNotification message ids correlate",
    ]);

    const bootRejected = {
      ...observed,
      sdk: sdkOf().map((event) =>
        event.action === "BootNotification"
          ? { ...event, response: { status: "Rejected" } }
          : event,
      ),
    };
    assert.deepEqual(failed(stationAssertions(edition, bootRejected)), [
      "SDK BootNotification is Accepted",
    ]);

    const otherReset = { ...observed, reset: { ...resetOf(), messageId: "reset-2" } };
    assert.deepEqual(failed(stationAssertions(edition, otherReset)), [
      "Reset message ids correlate",
    ]);

    const resetRefused = {
      ...observed,
      reset: { ...resetOf(), response: { status: "Rejected" } },
    };
    assert.deepEqual(failed(stationAssertions(edition, resetRefused)), [
      "peer Reset result is Accepted",
    ]);

    const hardReset = {
      ...observed,
      sdk: sdkOf().map((event) =>
        event.event === "call-received" ? { ...event, payload: { type: "Hard" } } : event,
      ),
    };
    assert.deepEqual(failed(stationAssertions(edition, hardReset)), [
      "SDK receives Reset " + reset,
    ]);

    const peerClosedFirst = {
      ...observed,
      sdk: sdkOf().map((event) =>
        event.event === "connection-closed" ? { ...event, initiator: "peer" } : event,
      ),
    };
    assert.deepEqual(failed(stationAssertions(edition, peerClosedFirst)), [
      "SDK closes the connection first",
    ]);

    // A lost connection (1006, not clean) or another close code must not pass
    // with evidence that differs from the committed clean 1000 close.
    const sdkClose = (fields) => ({
      ...observed,
      sdk: sdkOf().map((event) =>
        event.event === "connection-closed" ? { ...event, ...fields } : event,
      ),
    });
    assert.deepEqual(failed(stationAssertions(edition, sdkClose({ code: 1006, clean: false }))), [
      "SDK closes the connection cleanly with 1000",
      "both ends report the same close code",
    ]);
    assert.deepEqual(failed(stationAssertions(edition, sdkClose({ clean: false }))), [
      "SDK closes the connection cleanly with 1000",
    ]);
    assert.deepEqual(failed(stationAssertions(edition, sdkClose({ code: 1001 }))), [
      "SDK closes the connection cleanly with 1000",
      "both ends report the same close code",
    ]);

    // The ocpp-go CSMS writes `code: null`, an unexposed value
    // (docs/CONTAINER_CONTRACT.md:453-458): it is not held to the SDK's code,
    // while a code it does report is.
    const unexposedCode = (code) => ({
      ...observed,
      peer: peerOf().map((event) =>
        event.event === "connection-closed" ? { ...event, code } : event,
      ),
    });
    assert.deepEqual(failed(stationAssertions(edition, unexposedCode(null))), []);
    assert.deepEqual(failed(stationAssertions(edition, unexposedCode(1011))), [
      "both ends report the same close code",
    ]);

    const killed = {
      ...observed,
      peer: peerOf().filter(({ event }) => event !== "stopped"),
      peerExit: 137,
    };
    assert.deepEqual(failed(stationAssertions(edition, killed)), [
      "peer emits stopped",
      "peer CSMS exits 0 once stopped",
    ]);

    assert.deepEqual(
      failed(stationAssertions(edition, { sdk: [], peer: [], reset: null, peerExit: null })),
      [
        "SDK runs under node through wsClient",
        "SDK BootNotification is Accepted",
        "BootNotification message ids correlate",
        "peer Reset result is Accepted",
        "Reset message ids correlate",
        "SDK receives Reset " + reset,
        "SDK answers Reset",
        "SDK Reset answer message ids correlate",
        "SDK Reset answer is Accepted",
        "SDK session negotiates ocpp" + version,
        "peer session negotiates ocpp" + version,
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
  },
);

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
function fakeStation(calls, { version, reset } = stationEditions[0]) {
  const sdk = fakeSdk(stationSdkEvents(version, reset));
  let onBooted;
  const booted = new Promise((done) => (onBooted = done));
  sdk.boot = () => {
    calls.push(["<booted>"]);
    onBooted(sdk.events[3]);
  };
  // A station whose BootNotification got no answer reports no result and
  // exits 1, and the wait ends empty.
  sdk.fail = () => {
    sdk.events.splice(0, sdk.events.length, ...sdk.events.slice(0, 3));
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
async function runStation(
  answers,
  { boot = true, exits = true, edition = stationEditions[0] } = {},
) {
  const raw = mkdtempSync(join(tmpdir(), "ocpp-ts-interop-cell-"));
  const docker = fakeDocker({
    run: (args) => (args.includes("print-fixture") ? { code: 0, stdout: fixture } : { code: 0 }),
    port: { code: 0, stdout: "127.0.0.1:55001\n" },
    exec: (args) =>
      args.includes("call")
        ? { code: 0, stdout: JSON.stringify(resetResult(edition.version)) }
        : { code: 0 },
    wait: { code: 0, stdout: "0\n" },
    logs: { code: 0, stdout: jsonl(csmsPeerEvents(edition.version)) },
    ...answers,
  });
  const sdk = fakeStation(docker.calls, edition);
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
    const result = await runStationCell(edition.cell, context, { docker: docker.run, launch }).then(
      undefined,
      (error) => ({ error }),
    );
    return { result, created, calls: docker.calls, sdk, launchArgs };
  } finally {
    rmSync(raw, { recursive: true, force: true });
  }
}

test.each(stationEditions)(
  "drives the peer's Reset only once the SDK station's BootNotification was answered ($version)",
  async (edition) => {
    const { result, calls, launchArgs } = await runStation({}, { edition });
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
    assert.deepEqual(detached.slice(-5), [
      "server",
      "--version",
      edition.version,
      "--security-profile",
      "0",
    ]);
    assert.deepEqual(calls[reset].slice(-6), [
      "call",
      "--station",
      stationId,
      "Reset",
      "--payload",
      JSON.stringify({ type: edition.reset }),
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
    assert.ok(
      result.records.some(({ side, value }) => side === "peer" && value.event === "stopped"),
    );
    assert.deepEqual(classify(edition.cell, result.observation), { status: "pass", reasons: [] });
  },
);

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

// The cells of a second runtime: the order interleaves the runtimes, so
// that a summary built in run order would differ from one built in the
// order of the cells.
const bunMh16 = cell("C-mh-16-bun");
const bunGo16 = cell("S-go-16-bun");
const twoRuntimes = [cMh16, bunMh16, sGo16, bunGo16];
const twoPeers = {
  ...pins,
  images: {
    ...pins.images,
    lorenzodonini: "ghcr.io/otfabric/ocpp-interop-lorenzodonini@sha256:1f2e",
  },
};
const outcomeOf = (cell, status = "pass", reasons = []) => ({ ...outcome(status), cell, reasons });
const nodeOutcomes = [outcomeOf(cMh16), outcomeOf(sGo16)];
const bunOutcomes = [outcomeOf(bunMh16, "unsupported-by-peer", ["no 1.6"]), outcomeOf(bunGo16)];
const read = (directory, name) => readFileSync(join(directory, name), "utf8");

test("lists the cells of the summary in the order of the cells, not of the run", () => {
  const summary = (outcomes) =>
    JSON.parse(evidenceFiles(outcomes, twoPeers, { cells: twoRuntimes }).get("summary.json"));
  const ids = twoRuntimes.map(({ id }) => id);
  const ran = [...bunOutcomes, ...nodeOutcomes];
  assert.deepEqual(
    summary(ran).cells.map(({ id }) => id),
    ids,
  );
  assert.deepEqual(summary(ran.toReversed()), summary(ran));
});

test("a filtered write replaces its runtime's cells and keeps the other runtime's files and entries", () => {
  const directory = mkdtempSync(join(tmpdir(), "ocpp-ts-interop-evidence-"));
  const options = { cells: twoRuntimes };
  try {
    const all = [...nodeOutcomes, ...bunOutcomes];
    assert.equal(publishEvidence(directory, all, twoPeers, options), true);
    const full = read(directory, "summary.json");
    const bunFile = read(directory, "16-C-mh-16-bun.json");

    // The same results, run alone and in another order, write the same bytes.
    const filtered = { ...options, filtered: true };
    assert.equal(publishEvidence(directory, nodeOutcomes.toReversed(), twoPeers, filtered), true);
    assert.equal(read(directory, "summary.json"), full);
    assert.deepEqual(readdirSync(directory).toSorted(), [
      "16-C-mh-16-bun.json",
      "16-C-mh-16.json",
      "16-S-go-16-bun.json",
      "16-S-go-16.json",
      "summary.json",
    ]);
    assert.equal(read(directory, "16-C-mh-16-bun.json"), bunFile);

    // A changed result of the runtime run replaces its entry only.
    const changed = [outcomeOf(cMh16, "known-upstream-defect", ["upstream"]), nodeOutcomes[1]];
    assert.equal(publishEvidence(directory, changed, twoPeers, filtered), true);
    const entries = JSON.parse(read(directory, "summary.json")).cells;
    assert.deepEqual(
      entries.map(({ id, status }) => [id, status]),
      [
        ["C-mh-16", "known-upstream-defect"],
        ["C-mh-16-bun", "unsupported-by-peer"],
        ["S-go-16", "pass"],
        ["S-go-16-bun", "pass"],
      ],
    );
    assert.deepEqual(entries[1].reasons, ["no 1.6"]);
    assert.equal(read(directory, "16-C-mh-16-bun.json"), bunFile);

    // A failed cell still writes nothing.
    const before = read(directory, "summary.json");
    assert.equal(publishEvidence(directory, [outcomeOf(cMh16, "fail")], twoPeers, filtered), false);
    assert.equal(read(directory, "summary.json"), before);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("an unfiltered write removes the files of the cells it did not run", () => {
  const directory = mkdtempSync(join(tmpdir(), "ocpp-ts-interop-evidence-"));
  const options = { cells: twoRuntimes };
  try {
    publishEvidence(directory, [...nodeOutcomes, ...bunOutcomes], twoPeers, options);
    assert.equal(publishEvidence(directory, nodeOutcomes, twoPeers, options), true);
    assert.deepEqual(readdirSync(directory).toSorted(), [
      "16-C-mh-16.json",
      "16-S-go-16.json",
      "summary.json",
    ]);
    assert.deepEqual(
      JSON.parse(read(directory, "summary.json")).cells.map(({ id }) => id),
      ["C-mh-16", "S-go-16"],
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a filtered write removes the files of the cells no longer listed, and their entries", () => {
  const directory = mkdtempSync(join(tmpdir(), "ocpp-ts-interop-evidence-"));
  try {
    publishEvidence(directory, [...nodeOutcomes, ...bunOutcomes], twoPeers, {
      cells: twoRuntimes,
    });
    const bunFile = read(directory, "16-C-mh-16-bun.json");

    // S-go-16-bun leaves the list: its committed entry and file both go.
    const listed = [cMh16, bunMh16, sGo16];
    assert.equal(
      publishEvidence(directory, nodeOutcomes, twoPeers, { cells: listed, filtered: true }),
      true,
    );
    assert.deepEqual(readdirSync(directory).toSorted(), [
      "16-C-mh-16-bun.json",
      "16-C-mh-16.json",
      "16-S-go-16.json",
      "summary.json",
    ]);
    assert.deepEqual(
      JSON.parse(read(directory, "summary.json")).cells.map(({ id }) => id),
      ["C-mh-16", "C-mh-16-bun", "S-go-16"],
    );
    assert.equal(read(directory, "16-C-mh-16-bun.json"), bunFile);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a filtered write into a directory without a summary lists only the cells it ran", () => {
  const directory = mkdtempSync(join(tmpdir(), "ocpp-ts-interop-evidence-"));
  try {
    const filtered = { cells: twoRuntimes, filtered: true };
    assert.equal(publishEvidence(directory, nodeOutcomes, twoPeers, filtered), true);
    assert.deepEqual(readdirSync(directory).toSorted(), [
      "16-C-mh-16.json",
      "16-S-go-16.json",
      "summary.json",
    ]);
    assert.deepEqual(
      JSON.parse(read(directory, "summary.json")).cells.map(({ id }) => id),
      ["C-mh-16", "S-go-16"],
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("every runtime of the cells is a runtime the runner knows", () => {
  const unknown = cells.filter(({ runtime }) => !runtimes.includes(runtime));
  assert.deepEqual(
    unknown.map(({ id }) => id),
    [],
  );
});

// The reconnect scenario (#29): built here rather than taken from `cells`.
const reconnectCell = Object.freeze({ ...sGo16, id: "R-go-16", scenario: "reconnect" });

const reconnectSdkEvents = () => [
  runtimeRecord("station"),
  { event: "connection-opened", identity: stationId, connectionId: "c1" },
  { event: "session-opened", identity: stationId, connectionId: "c1", subprotocol: "ocpp1.6" },
  {
    event: "call-result",
    action: "BootNotification",
    messageId: "boot-1",
    ok: true,
    response: { currentTime: "2026-12-09T10:00:00Z", interval: 300, status: "Accepted" },
  },
  {
    event: "connection-closed",
    identity: stationId,
    connectionId: "c1",
    code: 1006,
    clean: false,
    initiator: "network",
  },
  { event: "reconnect-scheduled", identity: stationId, attempt: 1, delay: 500 },
  { event: "connection-opened", identity: stationId, connectionId: "c2" },
  { event: "session-opened", identity: stationId, connectionId: "c2", subprotocol: "ocpp1.6" },
  {
    event: "call-result",
    action: "BootNotification",
    messageId: "boot-2",
    ok: true,
    response: { currentTime: "2026-12-09T10:00:01Z", interval: 300, status: "Accepted" },
  },
  {
    event: "connection-closed",
    identity: stationId,
    connectionId: "c2",
    code: 1000,
    clean: true,
    initiator: "local",
  },
];

const reconnectPeerEvents = (instance) => [
  { instance, event: "ready", version: "1.6", port: 9000 },
  { instance, event: "connection-opened", station: stationId, subprotocol: "ocpp1.6" },
  {
    instance,
    event: "call-received",
    station: stationId,
    messageId: "boot-" + instance,
    action: "BootNotification",
  },
  {
    instance,
    event: "call-answered",
    station: stationId,
    messageId: "boot-" + instance,
    action: "BootNotification",
  },
  ...(instance === 2
    ? [
        { instance, event: "connection-closed", station: stationId, code: null },
        { instance, event: "stopped" },
      ]
    : []),
];

const reconnectObservation = () => ({
  sdk: reconnectSdkEvents(),
  peer: [...reconnectPeerEvents(1), ...reconnectPeerEvents(2)],
  firstExit: 137,
  secondExit: 0,
});

test("asserts the reconnect cell from both ends", () => {
  assert.deepEqual(failed(reconnectAssertions(reconnectCell, reconnectObservation())), []);
});

test("fails the reconnect cell on a clean first close", () => {
  const observation = reconnectObservation();
  observation.sdk[4] = { ...observation.sdk[4], code: 1000, clean: true, initiator: "peer" };
  assert.deepEqual(failed(reconnectAssertions(reconnectCell, observation)), [
    "SDK loses the first connection as 1006, unclean, network",
  ]);
});

test("fails the reconnect cell when the second BootNotification is not the peer's", () => {
  const observation = reconnectObservation();
  // The second peer received the first BootNotification's id: never the SDK's second one.
  observation.peer[observation.peer.length - 4] = {
    ...observation.peer.at(-4),
    messageId: "boot-1",
  };
  assert.deepEqual(failed(reconnectAssertions(reconnectCell, observation)), [
    "second BootNotification message ids correlate",
  ]);
});

test("fails the reconnect cell on a third connection, a reused id or a missing kill", () => {
  const third = reconnectObservation();
  third.sdk.push({ ...third.sdk[6], connectionId: "c3" });
  assert.ok(
    failed(reconnectAssertions(reconnectCell, third)).includes("SDK opens two connections"),
  );
  const reused = reconnectObservation();
  reused.sdk[6] = { ...reused.sdk[6], connectionId: "c1" };
  reused.sdk[7] = { ...reused.sdk[7], connectionId: "c1" };
  assert.ok(
    failed(reconnectAssertions(reconnectCell, reused)).includes(
      "SDK reopens on a new connection negotiating ocpp1.6",
    ),
  );
  const stopped = { ...reconnectObservation(), firstExit: 0 };
  assert.deepEqual(failed(reconnectAssertions(reconnectCell, stopped)), [
    "first peer CSMS is killed (137)",
  ]);
});

test("fails the reconnect cell when the killed peer writes more, less or out of order", () => {
  const sequence = "first peer writes ready, connection-opened, call-received, call-answered";
  for (const extra of ["connection-closed", "stopped"]) {
    const observation = reconnectObservation();
    observation.peer.splice(4, 0, { instance: 1, event: extra });
    assert.deepEqual(failed(reconnectAssertions(reconnectCell, observation)), [sequence], extra);
  }
  const unanswered = reconnectObservation();
  unanswered.peer.splice(3, 1);
  assert.deepEqual(failed(reconnectAssertions(reconnectCell, unanswered)), [sequence]);
  const swapped = reconnectObservation();
  [swapped.peer[2], swapped.peer[3]] = [swapped.peer[3], swapped.peer[2]];
  assert.deepEqual(failed(reconnectAssertions(reconnectCell, swapped)), [sequence]);
});

test("fails the reconnect cell when the SDK's last close is not a clean local 1000", () => {
  for (const change of [
    { code: 1006, clean: false, initiator: "network" },
    { code: 1001 },
    { clean: false },
    { initiator: "peer" },
    { connectionId: "c1" },
  ]) {
    const observation = reconnectObservation();
    observation.sdk[9] = { ...observation.sdk[9], ...change };
    assert.deepEqual(
      failed(reconnectAssertions(reconnectCell, observation)),
      ["SDK closes the second connection cleanly with 1000"],
      JSON.stringify(change),
    );
  }
});

/**
 * An SDK station that reconnects: it reports its first BootNotification at
 * launch, loses the connection once the first peer is killed, and reopens
 * once the second peer runs, unless `reconnects` is false. `boots` false
 * never reports the first BootNotification, `loses` false never reports the
 * lost connection; `exitsAt` "lost" or "reconnect" exits 1 instead of that
 * step. A first BootNotification answered with another `status` than
 * Accepted exits 1 right after it, as sdk-station-reconnect.mjs does.
 * Like launchSdk, an exit resolves the pending awaitEvent with undefined.
 */
function fakeReconnectingStation(
  calls,
  { reconnects = true, boots = true, loses = true, exitsAt, status = "Accepted" } = {},
) {
  const script = reconnectSdkEvents();
  script[3] = { ...script[3], response: { ...script[3].response, status } };
  const sdk = fakeSdk([]);
  let waiters = [];
  const end = (exit) => (value) => {
    for (const { done } of waiters) done(undefined);
    waiters = [];
    exit(value);
  };
  sdk.exit = end(sdk.exit);
  sdk.child.kill = end(sdk.child.kill);
  const push = (count) => {
    for (const event of script.splice(0, count)) {
      sdk.events.push(event);
      const matched = waiters.filter(({ predicate }) => predicate(event));
      waiters = waiters.filter((waiter) => !matched.includes(waiter));
      for (const { done } of matched) done(event);
    }
  };
  sdk.awaitEvent = (predicate) => {
    const seen = sdk.events.find(predicate);
    if (seen !== undefined) return Promise.resolve(seen);
    return new Promise((done) => waiters.push({ predicate, done }));
  };
  sdk.boot = () => {
    if (!boots) return;
    calls.push(["<booted>"]);
    push(4);
    if (status !== "Accepted") sdk.exit(1);
  };
  sdk.lose = () => {
    if (exitsAt === "lost") sdk.exit(1);
    else if (loses) push(2);
  };
  sdk.reconnect = () => {
    if (exitsAt === "reconnect") sdk.exit(1);
    else if (reconnects) push(3);
  };
  sdk.release = (line) => {
    calls.push(["<release>", line]);
    push(1);
    sdk.exit(0);
  };
  return sdk;
}

const firstPeer = "ocpp-ts-sdk-interop-R-go-16-t-1";
const secondPeer = "ocpp-ts-sdk-interop-R-go-16-t-2";

/**
 * Runs the reconnect cell against two scripted ocpp-go servers that answer
 * as in a passing run, unless `answers` says otherwise.
 */
async function runReconnect(answers = {}, { timeouts, ...station } = {}) {
  const raw = mkdtempSync(join(tmpdir(), "ocpp-ts-interop-cell-"));
  const calls = [];
  const sdk = fakeReconnectingStation(calls, station);
  const docker = fakeDocker({
    run: (args) => {
      if (args.includes("print-fixture")) return { code: 0, stdout: fixture };
      return { code: 0 };
    },
    kill: () => {
      setTimeout(sdk.lose, 0);
      return { code: 0 };
    },
    port: { code: 0, stdout: "127.0.0.1:55001\n" },
    wait: (args) => ({ code: 0, stdout: args[1] === firstPeer ? "137\n" : "0\n" }),
    logs: (args) => ({
      code: 0,
      stdout: jsonl(
        reconnectPeerEvents(args[1] === firstPeer ? 1 : 2).map(
          ({ instance: _instance, ...event }) => event,
        ),
      ),
    }),
    ...answers,
  });
  // The fake docker's calls and the SDK's steps, in one order.
  const run = async (args) => {
    const result = await docker.run(args);
    // The SDK reconnects once a second peer runs, whoever scripted its start.
    if (args[0] === "run" && args.includes(secondPeer) && result.code === 0) {
      setTimeout(sdk.reconnect, 0);
    }
    calls.push(args);
    return result;
  };
  const created = { containers: [], networks: [] };
  let launched;
  const launch = (_consumer, script, args) => {
    calls.push(["<launch>", script]);
    launched = { script, args };
    sdk.launched = true;
    setTimeout(sdk.boot, 0);
    return sdk;
  };
  try {
    const context = { image: "peer", consumer: {}, raw, created, suffix: "t" };
    const result = await runReconnectCell(reconnectCell, context, {
      docker: run,
      launch,
      timeouts,
    }).then(undefined, (error) => ({ error }));
    return { result, created, calls, sdk, launched };
  } finally {
    rmSync(raw, { recursive: true, force: true });
  }
}

test("kills the first peer CSMS once booted and reconnects to a second on the same port", async () => {
  const { result, calls, launched, created } = await runReconnect();
  assert.equal(result.error, undefined, String(result.error?.stack));
  const at = (predicate) => calls.findIndex(predicate);
  const first = at((args) => args[0] === "run" && args.includes(firstPeer));
  const launch = at((args) => args[0] === "<launch>");
  const booted = at((args) => args[0] === "<booted>");
  const kill = at((args) => args[0] === "kill" && args[1] === firstPeer);
  const waitFirst = at((args) => args[0] === "wait" && args[1] === firstPeer);
  const second = at((args) => args[0] === "run" && args.includes(secondPeer));
  const released = at((args) => args[0] === "<release>" && args[1] === "close");
  const stop = at((args) => args[0] === "stop" && args[1] === secondPeer);
  const waitSecond = at((args) => args[0] === "wait" && args[1] === secondPeer);
  const order = [first, launch, booted, kill, waitFirst, second, released, stop, waitSecond];
  assert.ok(
    order.every((index, i) => index >= 0 && (i === 0 || order[i - 1] < index)),
    JSON.stringify(calls),
  );
  // The first peer publishes an ephemeral loopback port, the second the same one.
  const published = (index) =>
    calls[index].slice(calls[index].indexOf("-p"), calls[index].indexOf("-p") + 2);
  assert.deepEqual(published(first), ["-p", "127.0.0.1::9000"]);
  assert.deepEqual(published(second), ["-p", "127.0.0.1:55001:9000"]);
  assert.equal(launched.script, "sdk-station-reconnect.mjs");
  assert.equal(launched.args[launched.args.indexOf("--url") + 1], "ws://127.0.0.1:55001/ocpp");
  assert.deepEqual(created.containers, [firstPeer, secondPeer]);
  // The killed peer's 137 is asserted on its own, never read as a peer failure.
  assert.ok(!result.observation.peerExits.includes(137));
  const peers = result.records.filter(({ side }) => side === "peer").map(({ value }) => value);
  assert.deepEqual([...new Set(peers.map(({ instance }) => instance))], [1, 2]);
  assert.deepEqual(classify(reconnectCell, result.observation), { status: "pass", reasons: [] });
});

test("kills the first peer only once it logged its answer to the first BootNotification", async () => {
  let reads = 0;
  const untagged = (instance) =>
    reconnectPeerEvents(instance).map(({ instance: _instance, ...event }) => event);
  const answered = untagged(1);
  const { result, calls } = await runReconnect(
    {
      logs: (args) => {
        if (args[1] !== firstPeer) return { code: 0, stdout: jsonl(untagged(2)) };
        // Not answered yet on the first two reads, as on a loaded runner.
        reads += 1;
        return { code: 0, stdout: jsonl(reads > 2 ? answered : answered.slice(0, 3)) };
      },
    },
    { timeouts: { answeredPoll: 1 } },
  );
  assert.equal(result.error, undefined, String(result.error?.stack));
  const firstLogs = calls
    .map((args, index) => ({ args, index }))
    .filter(({ args }) => args[0] === "logs" && args[1] === firstPeer);
  const kill = calls.findIndex((args) => args[0] === "kill" && args[1] === firstPeer);
  assert.ok(firstLogs.length >= 3, String(firstLogs.length));
  assert.ok(kill > firstLogs[2].index, JSON.stringify(calls));
  assert.equal(classify(reconnectCell, result.observation).status, "pass");
});

test("records the second peer's ready first, whether it wrote it before or after the exchange (#369)", async () => {
  const untagged = (instance) =>
    reconnectPeerEvents(instance).map(({ instance: _instance, ...event }) => event);
  const late = (events) => [...events.slice(1, 4), events[0], ...events.slice(4)];
  const peers = async (second) => {
    const { result } = await runReconnect({
      logs: (args) => ({
        code: 0,
        stdout: jsonl(args[1] === firstPeer ? untagged(1) : second),
      }),
    });
    assert.equal(result.error, undefined, String(result.error?.stack));
    assert.deepEqual(classify(reconnectCell, result.observation), { status: "pass", reasons: [] });
    return result.records.filter(({ side }) => side === "peer").map(({ value }) => value);
  };
  assert.equal(late(untagged(2))[3].event, "ready");
  const written = await peers(late(untagged(2)));
  assert.deepEqual(written, await peers(untagged(2)));
  assert.deepEqual(written, [...reconnectPeerEvents(1), ...reconnectPeerEvents(2)]);
});

test("fails the reconnect cell when the second peer never writes ready, whatever the order (#369)", async () => {
  const observation = reconnectObservation();
  observation.peer = observation.peer.filter(
    ({ instance, event }) => !(instance === 2 && event === "ready"),
  );
  assert.deepEqual(failed(reconnectAssertions(reconnectCell, observation)), [
    "second peer emits ready",
  ]);
  const untagged = (instance) =>
    reconnectPeerEvents(instance).map(({ instance: _instance, ...event }) => event);
  const { result } = await runReconnect({
    logs: (args) => ({
      code: 0,
      stdout: jsonl(
        args[1] === firstPeer ? untagged(1) : untagged(2).filter(({ event }) => event !== "ready"),
      ),
    }),
  });
  assert.equal(result.error, undefined, String(result.error?.stack));
  assert.equal(classify(reconnectCell, result.observation).status, "fail");
  const peers = result.records.filter(({ side }) => side === "peer").map(({ value }) => value);
  assert.ok(!peers.some(({ instance, event }) => instance === 2 && event === "ready"));
});

test("a first peer that never logs its answer times the cell out, still killed and cleaned up", async () => {
  const unanswered = reconnectPeerEvents(1)
    .slice(0, 3)
    .map(({ instance: _instance, ...event }) => event);
  const { result, calls, sdk, created } = await runReconnect(
    { logs: () => ({ code: 0, stdout: jsonl(unanswered) }) },
    { timeouts: { answered: 20, answeredPoll: 1 } },
  );
  assert.equal(result.error, undefined, String(result.error?.stack));
  assert.equal(result.observation.timedOut, true);
  assert.equal(sdk.killed, true);
  assert.ok(calls.some((args) => args[0] === "kill" && args[1] === firstPeer));
  assert.ok(calls.some((args) => args[0] === "wait" && args[1] === firstPeer));
  assert.ok(!calls.some((args) => args[0] === "run" && args.includes(secondPeer)));
  assert.deepEqual(created.containers, [firstPeer]);
  const verdict = classify(reconnectCell, result.observation);
  assert.equal(verdict.status, "fail");
  assert.ok(verdict.reasons.includes("timed out"), verdict.reasons.join("; "));
});

for (const stderr of [
  "Bind for 127.0.0.1:55001 failed: port is already allocated",
  "Ports are not available: exposing port TCP 127.0.0.1:55001 -> 0.0.0.0:0: " +
    "listen tcp 127.0.0.1:55001: bind: address already in use",
  "listen tcp4 127.0.0.1:55001: bind: address already in use",
]) {
  test("retries the second peer on: " + stderr, async () => {
    let refusals = 1;
    const { result, calls } = await runReconnect(
      {
        run: (args) => {
          if (args.includes("print-fixture")) return { code: 0, stdout: fixture };
          if (args.includes(secondPeer) && refusals-- > 0) return { code: 125, stderr };
          return { code: 0 };
        },
      },
      { timeouts: { portRetry: 1 } },
    );
    assert.equal(result.error, undefined, String(result.error?.stack));
    const tries = calls.filter((args) => args[0] === "run" && args.includes(secondPeer));
    assert.equal(tries.length, 2);
  });
}

test("retries the second peer a bounded number of times while its port is still allocated", async () => {
  let refusals = 2;
  const allocated = {
    code: 125,
    stderr: "Bind for 127.0.0.1:55001 failed: port is already allocated",
  };
  const answers = () => ({
    run: (args) => {
      if (args.includes("print-fixture")) return { code: 0, stdout: fixture };
      if (args.includes(secondPeer) && refusals-- > 0) return allocated;
      return { code: 0 };
    },
  });
  const passing = await runReconnect({}, {});
  assert.equal(passing.result.error, undefined);
  const retried = await runReconnect(answers(), { timeouts: { portRetry: 1 } });
  assert.equal(retried.result.error, undefined, String(retried.result.error?.stack));
  const secondRuns = retried.calls.filter((args) => args[0] === "run" && args.includes(secondPeer));
  assert.equal(secondRuns.length, 3);
  // The refused container exists, created: it is removed before the next try.
  assert.ok(retried.calls.some((args) => args[0] === "rm" && args.includes(secondPeer)));
  assert.equal(classify(reconnectCell, retried.result.observation).status, "pass");

  refusals = Infinity;
  const refused = await runReconnect(answers(), { timeouts: { portRetry: 1 } });
  assert.match(String(refused.result.error), /port is already allocated/);
  // 5 starts, so 4 retries, each after removing the refused container.
  const tries = refused.calls.filter((args) => args[0] === "run" && args.includes(secondPeer));
  assert.equal(tries.length, 5);
  const removals = refused.calls.filter(
    (args) => args.join(" ") === ["rm", "-f", secondPeer].join(" "),
  );
  assert.equal(removals.length, 4);
  // Both names were recorded before their containers were created.
  assert.deepEqual(refused.created.containers, [firstPeer, secondPeer]);
  assert.equal(refused.sdk.killed, true);
});

test("a failed second docker run leaves both names to remove", async () => {
  const { result, created, sdk } = await runReconnect({
    run: (args) => {
      if (args.includes("print-fixture")) return { code: 0, stdout: fixture };
      return args.includes(secondPeer) ? { code: 125, stderr: "no such image" } : { code: 0 };
    },
  });
  assert.match(String(result.error), /docker run: no such image/);
  assert.deepEqual(created.containers, [firstPeer, secondPeer]);
  assert.equal(sdk.killed, true);
});

test("a station that never reconnects within the timeout fails the cell, its child killed", async () => {
  const { result, sdk, calls } = await runReconnect(
    {},
    {
      reconnects: false,
      timeouts: { reconnect: 20 },
    },
  );
  assert.equal(result.error, undefined, String(result.error?.stack));
  assert.equal(result.observation.timedOut, true);
  assert.equal(sdk.killed, true);
  assert.ok(!calls.some((args) => args[0] === "<release>"));
  // The second peer is still stopped and its events collected.
  assert.ok(calls.some((args) => args[0] === "stop" && args[1] === secondPeer));
  const verdict = classify(reconnectCell, result.observation);
  assert.equal(verdict.status, "fail");
  assert.ok(verdict.reasons.includes("timed out"), verdict.reasons.join("; "));
});

/** Whether the first peer was stopped, never killed, with its events collected. */
function firstPeerStopped({ calls, result }) {
  const called = (name) => calls.some((args) => args[0] === name && args[1] === firstPeer);
  const peers = result.records.filter(({ side }) => side === "peer").map(({ value }) => value);
  return (
    called("stop") &&
    !called("kill") &&
    called("wait") &&
    called("logs") &&
    peers.length > 0 &&
    peers.every(({ instance }) => instance === 1)
  );
}

test("a first BootNotification never answered stops the first peer and kills the SDK", async () => {
  const run = await runReconnect({}, { boots: false, timeouts: { boot: 20, exit: 60_000 } });
  const { result, calls, sdk, created } = run;
  assert.equal(result.error, undefined, String(result.error?.stack));
  assert.ok(firstPeerStopped(run), JSON.stringify(calls));
  // Timed out on the boot itself: the SDK is not given `exit` more.
  assert.equal(result.observation.timedOut, true);
  assert.equal(sdk.killed, true);
  assert.ok(!calls.some((args) => args[0] === "run" && args.includes(secondPeer)));
  assert.deepEqual(created.containers, [firstPeer]);
  const verdict = classify(reconnectCell, result.observation);
  assert.equal(verdict.status, "fail");
  assert.ok(verdict.reasons.includes("timed out"), verdict.reasons.join("; "));
});

test("an SDK that never reports the lost connection starts no second peer and is killed", async () => {
  const { result, calls, sdk, created } = await runReconnect(
    {},
    { loses: false, timeouts: { lost: 20 } },
  );
  assert.equal(result.error, undefined, String(result.error?.stack));
  assert.ok(calls.some((args) => args[0] === "kill" && args[1] === firstPeer));
  assert.ok(!calls.some((args) => args.includes(secondPeer)), JSON.stringify(calls));
  assert.deepEqual(created.containers, [firstPeer]);
  assert.equal(result.observation.timedOut, true);
  assert.equal(sdk.killed, true);
  const verdict = classify(reconnectCell, result.observation);
  assert.equal(verdict.status, "fail");
  assert.ok(verdict.reasons.includes("timed out"), verdict.reasons.join("; "));
});

for (const exitsAt of ["lost", "reconnect"]) {
  test(
    "an SDK that exits while waiting for " + exitsAt + " reports its exit, not a timeout",
    async () => {
      const { result, calls, sdk } = await runReconnect({}, { exitsAt });
      assert.equal(result.error, undefined, String(result.error?.stack));
      assert.equal(result.observation.timedOut, false);
      assert.equal(sdk.killed, false);
      assert.deepEqual(result.observation.sdk, { exitCode: 1, signal: null });
      // The second peer starts only once the SDK lost the first connection.
      const second = calls.some((args) => args[0] === "run" && args.includes(secondPeer));
      assert.equal(second, exitsAt === "reconnect");
      const verdict = classify(reconnectCell, result.observation);
      assert.equal(verdict.status, "fail");
      assert.ok(verdict.reasons.includes("SDK exited 1"), verdict.reasons.join("; "));
      assert.ok(!verdict.reasons.includes("timed out"), verdict.reasons.join("; "));
    },
  );
}

for (const status of ["Rejected", "Pending"]) {
  test("a first BootNotification " + status + " stops the first peer, never killed", async () => {
    const run = await runReconnect({}, { status });
    const { result, calls, created } = run;
    assert.equal(result.error, undefined, String(result.error?.stack));
    assert.ok(firstPeerStopped(run), JSON.stringify(calls));
    assert.ok(!calls.some((args) => args[0] === "run" && args.includes(secondPeer)));
    assert.deepEqual(created.containers, [firstPeer]);
    assert.equal(result.observation.timedOut, false);
    assert.deepEqual(result.observation.sdk, { exitCode: 1, signal: null });
    const verdict = classify(reconnectCell, result.observation);
    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.reasons.includes("assertion failed: SDK first BootNotification is Accepted"),
      verdict.reasons.join("; "),
    );
  });
}

test("routes the reconnect scenario to its runner, and refuses another", () => {
  assert.equal(runnerFor(reconnectCell), runReconnectCell);
  assert.throws(
    () => runnerFor({ ...reconnectCell, scenario: "flap" }),
    /No runner for the scenario flap/,
  );
  assert.throws(
    () => runnerFor({ ...cMh16, scenario: "reconnect" }),
    /No runner for the scenario reconnect/,
  );
});
