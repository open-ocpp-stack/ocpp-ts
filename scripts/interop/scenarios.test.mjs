import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  cells,
  classify,
  correlateMessageIds,
  eventAssertions,
  normaliseEvidence,
  sdkLimitations,
  stableStringify,
  statuses,
  upstreamDefects,
} from "./scenarios.mjs";

const stationCsms16 = {
  id: "T-16",
  sdkRole: "csms",
  peer: "fixture-peer",
  peerRole: "station",
  version: "1.6",
  profile: 0,
  runtime: "node",
};

// The shape the pinned images print (docs/CAPABILITIES.md:126-150): every
// version entry has both roles, each with a boolean `supported` and the
// `sends` and `handles` lists, and the version's `features`.
const capabilities = (
  version,
  role,
  supported,
  features = { send: true, callResultError: true },
) => ({
  versions: {
    [version]: {
      features,
      client: {
        supported: role === "client" ? supported : false,
        sends: ["BootNotification"],
        handles: ["Reset"],
      },
      server: {
        supported: role === "server" ? supported : false,
        sends: ["Reset"],
        handles: ["BootNotification"],
      },
    },
  },
});

// The fields the classifier reads from the captured `print-capabilities` of
// the pinned images (otfabric/ocpp-interop v0.10.1), each list cut down to
// the actions the Boot/Reset runners drive.
const capturedRoles = {
  client: { supported: true, sends: ["BootNotification"], handles: ["Reset"] },
  server: { supported: true, sends: ["Reset"], handles: ["BootNotification"] },
};
const capturedVersion = {
  features: { send: false, callResultError: false },
  ...capturedRoles,
};
const captured = {
  mobilityhouse: {
    versions: { 1.6: capturedVersion, "2.0.1": capturedVersion, 2.1: capturedVersion },
  },
  lorenzodonini: { versions: { 1.6: capturedVersion, "2.0.1": capturedVersion } },
};

const unattempted = (cell, capabilitiesDocument) =>
  classify(cell, { attempted: false, capabilities: capabilitiesDocument }, noLists);

const passing = () => ({
  attempted: true,
  peerExits: [0, 0],
  ready: true,
  timedOut: false,
  sdk: { exitCode: 0, signal: null },
  assertions: [
    { name: "peer receives BootNotification", ok: true },
    { name: "SDK Reset result is Accepted", ok: true },
  ],
});

const noLists = { sdkLimitations: [], upstreamDefects: [] };

const defect = {
  cell: "T-16",
  citation: "docs/COMPATIBILITY.md:300",
  summary: "Reset answer carries statusInfo null",
  explains: ["SDK Reset result is Accepted"],
  reproduces: ["peer Reset answer carries statusInfo null"],
};

/** A run of the defect's cell where the peer shows the defect and the SDK refuses it. */
const reproduced = () => {
  const observation = passing();
  observation.assertions[1] = { name: "SDK Reset result is Accepted", ok: false };
  observation.assertions.push({ name: "peer Reset answer carries statusInfo null", ok: true });
  return observation;
};

test("classifies a peer that exits 5 as unsupported by the peer", () => {
  const observation = { ...passing(), peerExits: [5], assertions: [] };
  // The orchestrator stops at the 5: the SDK never runs and records nothing.
  delete observation.sdk;
  assert.equal(classify(stationCsms16, observation, noLists).status, "unsupported-by-peer");
});

test("a peer exit 5 after the SDK was launched is fail", () => {
  // The contract has the 5 before any network access: once the SDK runs, the
  // probe already saw the combination supported, so a later 5 is a failure.
  const observation = {
    ...passing(),
    sdkLaunched: true,
    peerExits: [0, 5],
    ready: false,
    assertions: [],
  };
  const verdict = classify(stationCsms16, observation, noLists);
  assert.equal(verdict.status, "fail");
  assert.ok(verdict.reasons.includes("peer exited 5 after the SDK was launched"));
  const quiet = { ...passing(), sdkLaunched: true, peerExits: [5] };
  assert.equal(classify(stationCsms16, quiet, noLists).status, "fail");
});

test("classifies a combination the peer's capabilities omit as unsupported by the peer without running it", () => {
  for (const omitted of [
    capabilities("1.6", "client", false),
    capabilities("1.6", "server", true),
    capabilities("2.0.1", "client", true),
    { versions: {} },
  ]) {
    const verdict = classify(stationCsms16, { attempted: false, capabilities: omitted }, noLists);
    assert.equal(verdict.status, "unsupported-by-peer", JSON.stringify(omitted));
  }
  const csmsPeer = { ...stationCsms16, sdkRole: "station", peerRole: "csms" };
  assert.equal(
    classify(
      csmsPeer,
      { attempted: false, capabilities: capabilities("1.6", "client", true) },
      noLists,
    ).status,
    "unsupported-by-peer",
  );
  assert.equal(
    classify(
      csmsPeer,
      { attempted: false, capabilities: capabilities("1.6", "server", true) },
      noLists,
    ).status,
    "not-tested",
  );
});

test("classifies a run whose assertions all hold as pass, and any failed assertion as fail", () => {
  assert.equal(classify(stationCsms16, passing(), noLists).status, "pass");
  const failed = passing();
  failed.assertions[1] = { name: "SDK Reset result is Accepted", ok: false };
  const verdict = classify(stationCsms16, failed, noLists);
  assert.equal(verdict.status, "fail");
  assert.match(verdict.reasons.join("\n"), /SDK Reset result is Accepted/);
  assert.equal(
    classify(stationCsms16, { ...passing(), assertions: [] }, noLists).status,
    "fail",
    "a run that asserted nothing is no pass",
  );
});

test("classifies a run on a listed upstream defect as known-upstream-defect, never pass", () => {
  const lists = { sdkLimitations: [], upstreamDefects: [defect] };
  const verdict = classify(stationCsms16, reproduced(), lists);
  assert.equal(verdict.status, "known-upstream-defect");
  assert.match(verdict.reasons.join("\n"), /docs\/COMPATIBILITY\.md:300/);
  for (const broken of [
    { ...defect, citation: "" },
    { ...defect, reproduces: [] },
    { ...defect, reproduces: ["SDK Reset result is Accepted"] },
  ]) {
    assert.throws(
      () =>
        classify(stationCsms16, reproduced(), { sdkLimitations: [], upstreamDefects: [broken] }),
      /citation|reproduce/,
      JSON.stringify(broken),
    );
  }
});

test("a listed upstream defect the run does not reproduce is fail, never known-upstream-defect", () => {
  const lists = { sdkLimitations: [], upstreamDefects: [defect] };
  // Upstream fixed it: the peer answers without the null, and every other
  // assertion holds. The cell must not stay known-upstream-defect nor pass.
  const fixed = classify(stationCsms16, passing(), lists);
  assert.equal(fixed.status, "fail");
  assert.ok(
    fixed.reasons.includes("defect not reproduced: peer Reset answer carries statusInfo null"),
  );
  const notShown = reproduced();
  notShown.assertions[2] = { name: "peer Reset answer carries statusInfo null", ok: false };
  assert.equal(classify(stationCsms16, notShown, lists).status, "fail");
});

test("a listed upstream defect does not hide a failure it does not explain", () => {
  const lists = { sdkLimitations: [], upstreamDefects: [defect] };
  const unrelated = passing();
  unrelated.assertions[0] = { name: "peer receives BootNotification", ok: false };
  assert.equal(classify(stationCsms16, unrelated, lists).status, "fail");
  assert.equal(classify(stationCsms16, { ...passing(), timedOut: true }, lists).status, "fail");
  assert.equal(classify(stationCsms16, { ...passing(), peerExits: [0, 3] }, lists).status, "fail");
});

test("a peer that exits 1, 2, 3 or 4, a timeout or an SDK crash is fail, never unsupported or not-tested", () => {
  const cases = [
    ["peer exits 1", { peerExits: [0, 1] }],
    ["peer exits 2", { peerExits: [2] }],
    ["peer exits 3", { peerExits: [3] }],
    ["peer exits 4", { peerExits: [4] }],
    ["peer killed", { peerExits: [137] }],
    ["peer without exit code", { peerExits: [null] }],
    ["peer exits 5 and 3", { peerExits: [5, 3] }],
    ["readiness file missing", { ready: false }],
    ["timeout", { timedOut: true }],
    ["SDK exits 1", { sdk: { exitCode: 1, signal: null } }],
    ["SDK killed", { sdk: { exitCode: null, signal: "SIGKILL" } }],
    ["SDK never reported", { sdk: undefined }],
    ["peer exits 5 and SDK crashes", { peerExits: [5], sdk: { exitCode: 1, signal: null } }],
    [
      "expected event missing",
      { assertions: eventAssertions("peer", [{ event: "connection-opened" }], ["call-received"]) },
    ],
  ];
  for (const [label, change] of cases) {
    const verdict = classify(stationCsms16, { ...passing(), ...change }, noLists);
    assert.equal(verdict.status, "fail", label);
    assert.notEqual(verdict.reasons.length, 0, label);
  }
  const limited = {
    sdkLimitations: [{ cell: "T-16", reason: "declared" }],
    upstreamDefects: [],
  };
  assert.equal(
    classify(stationCsms16, { ...passing(), peerExits: [3] }, limited).status,
    "fail",
    "a declared SDK limitation never hides an attempted run",
  );
  assert.equal(
    classify(stationCsms16, { attempted: false, capabilities: null }, noLists).status,
    "fail",
    "unreadable capabilities are a failure",
  );
});

test("a capabilities document of unknown shape is fail, not unsupported", () => {
  // After a pin bump that changed the format, no cell may turn into an
  // omission and overwrite the committed passes.
  const limited = {
    sdkLimitations: [{ cell: "T-16", reason: "declared" }],
    upstreamDefects: [],
  };
  for (const unknown of [
    {},
    [],
    { versions: [] },
    { versions: "1.6" },
    { versions: null },
    { versions: { 1.6: null } },
    { versions: { 1.6: [] } },
    { versions: { 1.6: true } },
    { versions: { 1.6: { server: { supported: true } } } },
    { versions: { 1.6: { client: {} } } },
    { versions: { 1.6: { client: null } } },
    { versions: { 1.6: { client: { supported: "true" } } } },
    { versions: { 1.6: { client: { supported: 1 } } } },
    { adapter: "mobilityhouse", roles: { client: ["1.6"] } },
  ]) {
    for (const lists of [noLists, limited]) {
      const verdict = classify(stationCsms16, { attempted: false, capabilities: unknown }, lists);
      assert.equal(verdict.status, "fail", JSON.stringify(unknown));
      assert.match(verdict.reasons.join(";"), /unknown shape/, JSON.stringify(unknown));
    }
  }
});

test("a cell not attempted is not-tested, or unsupported by the SDK when declared", () => {
  assert.equal(classify(stationCsms16, { attempted: false }, noLists).status, "not-tested");
  assert.equal(
    classify(
      stationCsms16,
      { attempted: false, capabilities: capabilities("1.6", "client", true) },
      noLists,
    ).status,
    "not-tested",
  );
  const limited = {
    sdkLimitations: [{ cell: "T-16", reason: "bunServerAdapter has no profile 3" }],
    upstreamDefects: [],
  };
  assert.equal(classify(stationCsms16, { attempted: false }, limited).status, "unsupported-by-sdk");
  assert.equal(
    classify(stationCsms16, passing(), limited).status,
    "pass",
    "unsupported-by-sdk is never inferred from a run",
  );
});

test("normalises ports, timestamps, message and connection ids out of committed evidence", () => {
  const evidence = normaliseEvidence({
    cell: stationCsms16,
    status: "pass",
    reasons: [],
    records: [
      {
        side: "peer",
        value: {
          event: "ready",
          time: "2026-12-05T10:11:12.345Z",
          url: "ws://host.docker.internal:54321/ocpp",
          version: "1.6",
        },
      },
      {
        side: "sdk",
        value: {
          event: "session-opened",
          time: "2026-12-05T10:11:12Z",
          connectionId: "c-17",
          runId: "r-9",
          port: 54321,
          subprotocol: "ocpp1.6",
        },
      },
      {
        side: "peer",
        value: {
          event: "connection-opened",
          time: "2026-12-05T10:11:13Z",
          remote: "172.17.0.1:61234",
          subprotocol: "ocpp1.6",
        },
      },
      {
        side: "peer",
        value: {
          event: "call-result",
          messageId: "8c1e",
          action: "BootNotification",
          payload: { currentTime: "2026-12-05T10:11:14.000Z", interval: 300, status: "Accepted" },
          elapsedMs: 12,
        },
      },
      {
        side: "sdk",
        value: { event: "call-result", durationMs: 4, messageId: "abc", status: "Accepted" },
      },
    ],
  });
  const text = stableStringify(evidence);
  for (const volatile of ["54321", "61234", "172.17", "2026-12-05", "8c1e", "abc", "c-17", "r-9"]) {
    assert.doesNotMatch(text, new RegExp(volatile.replace(".", "\\.")), volatile);
  }
  assert.deepEqual(
    evidence.peer.map(({ event }) => event),
    ["ready", "connection-opened", "call-result"],
  );
  assert.deepEqual(
    evidence.sdk.map(({ event }) => event),
    ["session-opened", "call-result"],
  );
  assert.equal(evidence.peer[0].url, "ws://host.docker.internal:<port>/ocpp");
  assert.deepEqual(evidence.peer[2].payload, {
    currentTime: "<time>",
    interval: 300,
    status: "Accepted",
  });
  assert.equal(evidence.sdk[0].subprotocol, "ocpp1.6");
  assert.equal(evidence.cell.id, "T-16");
  assert.throws(
    () =>
      normaliseEvidence({
        cell: stationCsms16,
        status: "pass",
        reasons: [],
        records: [{ side: "x", value: {} }],
      }),
    /side/,
  );
});

test("normalising the same run with another interleaving or key order gives the same bytes", () => {
  const sdk = [
    {
      side: "sdk",
      value: { event: "session-opened", subprotocol: "ocpp1.6", time: "2026-12-05T10:00:00Z" },
    },
    { side: "sdk", value: { messageId: "1", event: "call-received", action: "BootNotification" } },
  ];
  const peer = [
    { side: "peer", value: { event: "connection-opened", compression: false } },
    { side: "peer", value: { event: "call-sent", action: "BootNotification", messageId: "1" } },
  ];
  const reordered = (records) =>
    records.map(({ side, value }) => ({
      side,
      value: Object.fromEntries(Object.entries(value).reverse()),
    }));
  const run = (records) =>
    stableStringify(
      normaliseEvidence({ cell: stationCsms16, status: "pass", reasons: [], records }),
    );
  const first = run([sdk[0], peer[0], sdk[1], peer[1]]);
  const second = run(reordered([peer[0], peer[1], sdk[0], sdk[1]]));
  assert.notEqual(first, "");
  assert.equal(first, second);
  assert.ok(first.endsWith("}\n"));
  const parsed = JSON.parse(first);
  assert.deepEqual(Object.keys(parsed), ["cell", "peer", "reasons", "sdk", "status"]);
  assert.deepEqual(Object.keys(parsed.sdk[1]), ["action", "event", "messageId"]);
});

test("correlates message ids on raw data before they are stripped", () => {
  const sent = { event: "call-sent", action: "Reset", messageId: "42" };
  assert.equal(
    correlateMessageIds("Reset", sent, { event: "call-received", action: "Reset", messageId: "42" })
      .ok,
    true,
  );
  for (const other of [
    { event: "call-received", action: "Reset", messageId: "43" },
    { event: "call-received", action: "Reset" },
    undefined,
  ]) {
    assert.equal(correlateMessageIds("Reset", sent, other).ok, false);
  }
  assert.equal(correlateMessageIds("Reset", { action: "Reset" }, { action: "Reset" }).ok, false);
});

test("marks lorenzodonini 2.1 unsupported in both roles from its capabilities", () => {
  for (const id of ["S-go-21", "C-go-21"]) {
    const cell = cells.find((entry) => entry.id === id);
    assert.ok(cell, id);
    assert.equal(cell.version, "2.1");
    const verdict = unattempted(cell, captured.lorenzodonini);
    assert.equal(verdict.status, "unsupported-by-peer", id);
    const role = cell.peerRole === "csms" ? "server" : "client";
    assert.deepEqual(verdict.reasons, ["peer capabilities omit " + role + " 2.1"], id);
  }
});

const sendCell = {
  ...stationCsms16,
  id: "T-21-send",
  version: "2.1",
  feature: "send",
};

test("a feature cell is unsupported by the peer when its capabilities declare the feature false", () => {
  for (const feature of ["send", "callResultError"]) {
    for (const peerRole of ["station", "csms"]) {
      const cell = {
        ...sendCell,
        feature,
        peerRole,
        sdkRole: peerRole === "csms" ? "station" : "csms",
      };
      const role = peerRole === "csms" ? "server" : "client";
      const verdict = unattempted(
        cell,
        capabilities("2.1", role, true, { send: true, callResultError: true, [feature]: false }),
      );
      assert.equal(verdict.status, "unsupported-by-peer", feature + " " + peerRole);
      assert.deepEqual(verdict.reasons, [
        "peer capabilities declare features." + feature + " false for 2.1",
      ]);
    }
  }
  // The version and role checks come first.
  assert.deepEqual(unattempted(sendCell, { versions: {} }).reasons, [
    "peer capabilities omit client 2.1",
  ]);
});

test("a feature cell whose capabilities have no boolean flag is fail, never unsupported", () => {
  const roles = capabilities("2.1", "client", true).versions["2.1"];
  for (const features of [
    undefined,
    null,
    [],
    "send",
    {},
    { send: "false" },
    { send: 0 },
    { send: null },
  ]) {
    const entry = { ...roles, features };
    if (features === undefined) delete entry.features;
    const verdict = unattempted(sendCell, { versions: { 2.1: entry } });
    assert.equal(verdict.status, "fail", JSON.stringify(features));
    assert.match(verdict.reasons.join(";"), /unknown shape/, JSON.stringify(features));
  }
});

test("a role the peer declares unsupported needs neither its lists nor the features", () => {
  // Malformed `features` and a role without `sends` or `handles`: the
  // explicit `supported: false` is a declared omission all the same.
  const document = { versions: { 2.1: { features: "x", server: { supported: false } } } };
  const stationCell = {
    ...stationCsms16,
    id: "T-21",
    sdkRole: "station",
    peerRole: "csms",
    version: "2.1",
  };
  for (const cell of [stationCell, { ...stationCell, id: "T-21-send", feature: "send" }]) {
    const verdict = unattempted(cell, document);
    assert.equal(verdict.status, "unsupported-by-peer", cell.id);
    assert.deepEqual(verdict.reasons, ["peer capabilities omit server 2.1"], cell.id);
  }
});

test("a feature cell whose flag is true is left not-tested for the runner to refuse", () => {
  assert.equal(unattempted(sendCell, capabilities("2.1", "client", true)).status, "not-tested");
});

test("drives on mobilityhouse 2.1 only actions its fixture handles", () => {
  // On mobilityhouse 2.1 a CALL without a handler gets no answer: a cell
  // must not be run against a peer role that does not list what it drives.
  const station21 = { ...stationCsms16, id: "T-21", version: "2.1" };
  const csms21 = { ...station21, sdkRole: "station", peerRole: "csms" };
  const withList = (role, list, actions) => {
    const document = capabilities("2.1", role, true);
    document.versions["2.1"][role][list] = actions;
    return document;
  };
  for (const [cell, role, list, action] of [
    [station21, "client", "sends", "BootNotification"],
    [station21, "client", "handles", "Reset"],
    [csms21, "server", "handles", "BootNotification"],
    [csms21, "server", "sends", "Reset"],
  ]) {
    const verdict = unattempted(cell, withList(role, list, ["Heartbeat"]));
    assert.equal(verdict.status, "unsupported-by-peer", role + " " + list);
    assert.deepEqual(verdict.reasons, [
      "peer capabilities omit " + action + " from " + role + " 2.1 " + list,
    ]);
    for (const broken of [undefined, null, "Reset", { 0: action }]) {
      const unknown = unattempted(cell, withList(role, list, broken));
      assert.equal(unknown.status, "fail", role + " " + list + " " + JSON.stringify(broken));
      assert.match(unknown.reasons.join(";"), /unknown shape/);
    }
  }
  assert.equal(unattempted(station21, captured.mobilityhouse).status, "not-tested");
  assert.equal(unattempted(csms21, captured.mobilityhouse).status, "not-tested");
});

test("the captured capabilities of the pinned peers give every cell its expected verdict", () => {
  // Every captured peer and version lists the driven actions, so the cells
  // that ran before keep their verdict; the 2.1 cells the peers cannot run
  // come out unsupported-by-peer.
  const verdicts = Object.fromEntries(
    cells.map((cell) => [
      cell.id,
      classify(cell, { attempted: false, capabilities: captured[cell.peer] }).status,
    ]),
  );
  const unsupported = "unsupported-by-peer";
  assert.deepEqual(verdicts, {
    "C-mh-16": "not-tested",
    "S-go-16": "not-tested",
    "S-go-201": "not-tested",
    "C-mh-201": "not-tested",
    "C-go-201": "not-tested",
    "S-mh-21": "not-tested",
    "C-mh-21": "not-tested",
    "S-go-21": unsupported,
    "C-go-21": unsupported,
    "S-mh-21-send": unsupported,
    "S-mh-21-callresulterror": unsupported,
    "C-mh-21-send": unsupported,
    "C-mh-21-callresulterror": unsupported,
    "S-go-21-send": unsupported,
    "S-go-21-callresulterror": unsupported,
    "C-go-21-send": unsupported,
    "C-go-21-callresulterror": unsupported,
    "C-mh-16-bun": "not-tested",
    "S-go-16-bun": "not-tested",
    "S-go-16-reconnect": "not-tested",
    "S-go-16-reconnect-bun": "not-tested",
  });
});

test("keeps a cell's feature in its committed evidence", () => {
  const run = (cell) => normaliseEvidence({ cell, status: "pass", reasons: [], records: [] }).cell;
  assert.equal(run(sendCell).feature, "send");
  assert.equal(Object.hasOwn(run(stationCsms16), "feature"), false);
});

test("lists each cell of the matrix once, with its role, peer and version", () => {
  assert.deepEqual(
    cells.map(({ id, sdkRole, peer, peerRole, version, profile, runtime, feature }) => [
      id,
      sdkRole,
      peer,
      peerRole,
      version,
      profile,
      runtime,
      feature,
    ]),
    [
      ["C-mh-16", "csms", "mobilityhouse", "station", "1.6", 0, "node", undefined],
      ["S-go-16", "station", "lorenzodonini", "csms", "1.6", 0, "node", undefined],
      ["S-go-201", "station", "lorenzodonini", "csms", "2.0.1", 0, "node", undefined],
      ["C-mh-201", "csms", "mobilityhouse", "station", "2.0.1", 0, "node", undefined],
      ["C-go-201", "csms", "lorenzodonini", "station", "2.0.1", 0, "node", undefined],
      ["S-mh-21", "station", "mobilityhouse", "csms", "2.1", 0, "node", undefined],
      ["C-mh-21", "csms", "mobilityhouse", "station", "2.1", 0, "node", undefined],
      ["S-go-21", "station", "lorenzodonini", "csms", "2.1", 0, "node", undefined],
      ["C-go-21", "csms", "lorenzodonini", "station", "2.1", 0, "node", undefined],
      ["S-mh-21-send", "station", "mobilityhouse", "csms", "2.1", 0, "node", "send"],
      [
        "S-mh-21-callresulterror",
        "station",
        "mobilityhouse",
        "csms",
        "2.1",
        0,
        "node",
        "callResultError",
      ],
      ["C-mh-21-send", "csms", "mobilityhouse", "station", "2.1", 0, "node", "send"],
      [
        "C-mh-21-callresulterror",
        "csms",
        "mobilityhouse",
        "station",
        "2.1",
        0,
        "node",
        "callResultError",
      ],
      ["S-go-21-send", "station", "lorenzodonini", "csms", "2.1", 0, "node", "send"],
      [
        "S-go-21-callresulterror",
        "station",
        "lorenzodonini",
        "csms",
        "2.1",
        0,
        "node",
        "callResultError",
      ],
      ["C-go-21-send", "csms", "lorenzodonini", "station", "2.1", 0, "node", "send"],
      [
        "C-go-21-callresulterror",
        "csms",
        "lorenzodonini",
        "station",
        "2.1",
        0,
        "node",
        "callResultError",
      ],
      ["C-mh-16-bun", "csms", "mobilityhouse", "station", "1.6", 0, "bun", undefined],
      ["S-go-16-bun", "station", "lorenzodonini", "csms", "1.6", 0, "bun", undefined],
      ["S-go-16-reconnect", "station", "lorenzodonini", "csms", "1.6", 0, "node", undefined],
      ["S-go-16-reconnect-bun", "station", "lorenzodonini", "csms", "1.6", 0, "bun", undefined],
    ],
  );
  assert.deepEqual(
    cells
      .filter(({ scenario }) => scenario !== undefined)
      .map(({ id, scenario }) => [id, scenario]),
    [
      ["S-go-16-reconnect", "reconnect"],
      ["S-go-16-reconnect-bun", "reconnect"],
    ],
  );
  assert.equal(new Set(cells.map(({ id }) => id)).size, cells.length);
  const tuple = ({ sdkRole, peer, version, profile, runtime, feature, scenario }) =>
    [sdkRole, peer, version, profile, runtime, feature, scenario].join("|");
  assert.equal(new Set(cells.map(tuple)).size, cells.length);
  assert.ok(Object.isFrozen(cells));
  assert.deepEqual(sdkLimitations, []);
  // Only C-go-201 is a listed upstream defect: the ocpp-go 2.0.1 station's
  // Reset answer, which only the SDK's Reset result may fail on.
  assert.deepEqual(
    upstreamDefects.map(({ cell, citation, explains }) => [cell, citation, explains]),
    [["C-go-201", "ocpp-interop docs/COMPATIBILITY.md:300", ["SDK Reset result is Accepted"]]],
  );
  assert.deepEqual(Object.values(statuses).toSorted(), [
    "fail",
    "known-upstream-defect",
    "not-tested",
    "pass",
    "unsupported-by-peer",
    "unsupported-by-sdk",
  ]);
});

test("classifies a reconnect cell that did not reconnect as fail, never unsupported", () => {
  const reconnectCells = cells.filter(({ scenario }) => scenario === "reconnect");
  assert.equal(reconnectCells.length, 2);
  for (const cell of reconnectCells) {
    const missed = passing();
    missed.assertions[1] = { name: "SDK second BootNotification is Accepted", ok: false };
    const unreconnected = classify(cell, missed);
    assert.equal(unreconnected.status, "fail", cell.id);
    assert.match(unreconnected.reasons.join("\n"), /SDK second BootNotification is Accepted/);
    const timedOut = classify(cell, { ...passing(), timedOut: true });
    assert.equal(timedOut.status, "fail", cell.id);
    assert.ok(timedOut.reasons.includes("timed out"), cell.id);
    const lateUnsupported = { ...passing(), sdkLaunched: true, peerExits: [0, 5] };
    assert.equal(classify(cell, lateUnsupported).status, "fail", cell.id);
  }
});

test("the evidence of a scenario cell names its scenario, and of another none", () => {
  const reconnect = { ...stationCsms16, id: "T-16-reconnect", scenario: "reconnect" };
  const named = normaliseEvidence({ cell: reconnect, status: "pass", reasons: [], records: [] });
  assert.equal(named.cell.scenario, "reconnect");
  const plain = normaliseEvidence({
    cell: stationCsms16,
    status: "pass",
    reasons: [],
    records: [],
  });
  assert.ok(!Object.hasOwn(plain.cell, "scenario"));
});
