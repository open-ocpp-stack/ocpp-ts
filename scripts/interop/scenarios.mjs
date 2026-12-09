// Matrix data, verdicts and evidence normalisation of the SDK interop
// harness (#29). Pure: no I/O and no dependency, so scenarios.test.mjs pins
// every rule that decides a verdict.
//
// Facts about the peers come from otfabric/ocpp-interop v0.10.1
// (07f33a0c8a3d944a041a90cfc9a2889fafa5485a); citations are paths in that
// repository.

export const statuses = Object.freeze({
  pass: "pass",
  fail: "fail",
  unsupportedBySdk: "unsupported-by-sdk",
  unsupportedByPeer: "unsupported-by-peer",
  notTested: "not-tested",
  knownUpstreamDefect: "known-upstream-defect",
});

// The SEND (P4-21 §4.2.4) and CALLRESULTERROR (P4-21 §4.1.3, §4.2.3) cells
// of 2.1. `feature` names the flag of the peer's capabilities that decides
// them. The capability answers once per version, not per role, yet each SDK
// role gets its own cell: each direction would be its own exchange, and both
// roles of a peer read the same flag.
const featureCells = ["mobilityhouse", "lorenzodonini"].flatMap((peer) => {
  const short = peer === "mobilityhouse" ? "mh" : "go";
  return [
    ["S", "station", "csms"],
    ["C", "csms", "station"],
  ].flatMap(([prefix, sdkRole, peerRole]) =>
    [
      ["send", "send"],
      ["callresulterror", "callResultError"],
    ].map(([suffix, feature]) => ({
      id: prefix + "-" + short + "-21-" + suffix,
      sdkRole,
      peer,
      peerRole,
      version: "2.1",
      profile: 0,
      runtime: "node",
      feature,
    })),
  );
});

/**
 * One cell per SDK role, peer, OCPP version, security profile and runtime,
 * and an optional `feature` (a key of the capabilities' `features`) for a
 * cell that exercises that frame type rather than the Boot/Reset exchange,
 * or an optional `scenario` (`reconnect`) for a cell that run-sdk.mjs drives
 * through the runner of that scenario. Later cells are appended; the shape
 * stays.
 */
export const cells = Object.freeze(
  [
    {
      id: "C-mh-16",
      sdkRole: "csms",
      peer: "mobilityhouse",
      peerRole: "station",
      version: "1.6",
      profile: 0,
      runtime: "node",
    },
    {
      id: "S-go-16",
      sdkRole: "station",
      peer: "lorenzodonini",
      peerRole: "csms",
      version: "1.6",
      profile: 0,
      runtime: "node",
    },
    {
      id: "S-go-201",
      sdkRole: "station",
      peer: "lorenzodonini",
      peerRole: "csms",
      version: "2.0.1",
      profile: 0,
      runtime: "node",
    },
    {
      id: "C-mh-201",
      sdkRole: "csms",
      peer: "mobilityhouse",
      peerRole: "station",
      version: "2.0.1",
      profile: 0,
      runtime: "node",
    },
    {
      id: "C-go-201",
      sdkRole: "csms",
      peer: "lorenzodonini",
      peerRole: "station",
      version: "2.0.1",
      profile: 0,
      runtime: "node",
    },
    {
      id: "S-mh-21",
      sdkRole: "station",
      peer: "mobilityhouse",
      peerRole: "csms",
      version: "2.1",
      profile: 0,
      runtime: "node",
    },
    {
      id: "C-mh-21",
      sdkRole: "csms",
      peer: "mobilityhouse",
      peerRole: "station",
      version: "2.1",
      profile: 0,
      runtime: "node",
    },
    {
      id: "S-go-21",
      sdkRole: "station",
      peer: "lorenzodonini",
      peerRole: "csms",
      version: "2.1",
      profile: 0,
      runtime: "node",
    },
    {
      id: "C-go-21",
      sdkRole: "csms",
      peer: "lorenzodonini",
      peerRole: "station",
      version: "2.1",
      profile: 0,
      runtime: "node",
    },
    ...featureCells,
    // The 1.6 Boot/Reset exchange again, with the SDK under Bun (#29): its
    // own server (Bun.serve) and client (the global WebSocket).
    {
      id: "C-mh-16-bun",
      sdkRole: "csms",
      peer: "mobilityhouse",
      peerRole: "station",
      version: "1.6",
      profile: 0,
      runtime: "bun",
    },
    {
      id: "S-go-16-bun",
      sdkRole: "station",
      peer: "lorenzodonini",
      peerRole: "csms",
      version: "1.6",
      profile: 0,
      runtime: "bun",
    },
    // The SDK station through a reconnect (#29): the harness kills the
    // ocpp-go CSMS and starts a fresh one on the same port, and the SDK
    // reconnects and boots again, under Node and under Bun.
    {
      id: "S-go-16-reconnect",
      sdkRole: "station",
      peer: "lorenzodonini",
      peerRole: "csms",
      version: "1.6",
      profile: 0,
      runtime: "node",
      scenario: "reconnect",
    },
    {
      id: "S-go-16-reconnect-bun",
      sdkRole: "station",
      peer: "lorenzodonini",
      peerRole: "csms",
      version: "1.6",
      profile: 0,
      runtime: "bun",
      scenario: "reconnect",
    },
  ].map((cell) => Object.freeze(cell)),
);

/**
 * The actions the Boot/Reset runners drive, by peer role: the lists of the
 * peer role's capabilities (`sends`, `handles`) that must name each one. On
 * mobilityhouse 2.1 a CALL without a handler gets no answer, so a cell is
 * not run against a peer role that does not declare them.
 */
export const drivenActions = Object.freeze({
  csms: Object.freeze({
    handles: Object.freeze(["BootNotification"]),
    sends: Object.freeze(["Reset"]),
  }),
  station: Object.freeze({
    sends: Object.freeze(["BootNotification"]),
    handles: Object.freeze(["Reset"]),
  }),
});

/**
 * Declared SDK limitations: `{ cell, reason }`. A cell listed here is
 * `unsupported-by-sdk` when it is not run; a run is never classified so.
 */
export const sdkLimitations = Object.freeze([]);

/**
 * Upstream defects a cell is known to hit: `{ cell, citation, summary,
 * explains, reproduces }`, where `citation` points into ocpp-interop's
 * docs/COMPATIBILITY.md (lines 294-318 list them), `explains` names the
 * assertions the defect makes fail, and `reproduces` the assertions, specific
 * to the defect, that must hold for the run to show it. Such a cell is never
 * a pass, and a run that does not reproduce its defect is a failure: a fixed
 * upstream must not stay known-upstream-defect.
 */
export const upstreamDefects = Object.freeze(
  [
    {
      // The ocpp-go v0.19.0 2.0.1 station writes `"statusInfo": null` in its
      // Reset answer, which the OCA schema forbids: the SDK, which validates
      // it, refuses the answer (capabilities report § 6).
      cell: "C-go-201",
      citation: "ocpp-interop docs/COMPATIBILITY.md:300",
      summary: "the ocpp-go 2.0.1 station answers Reset with statusInfo null",
      explains: ["SDK Reset result is Accepted"],
      reproduces: [
        "peer Reset answer carries statusInfo null",
        "SDK refuses the Reset answer as invalid-response",
      ],
    },
  ].map((defect) => Object.freeze(defect)),
);

// print-capabilities names the roles after the adapter's command
// (docs/CAPABILITIES.md:3-20): a peer station runs `client`, a peer CSMS
// runs `server`.
const capabilityRole = { station: "client", csms: "server" };

// docs/CONTAINER_CONTRACT.md:525-532: 0 success, 5 not supported (version,
// role, profile, action), checked before any network access. Every other
// code (1 failed, 2 usage, 3 connect, 4 fixture, a signal) is a failure.
const unsupportedExit = 5;

function checkLists({ sdkLimitations: limitations, upstreamDefects: defects }) {
  for (const limitation of limitations) {
    if (typeof limitation.cell !== "string" || !limitation.reason) {
      throw new TypeError("An SDK limitation needs a cell and a reason");
    }
  }
  for (const defect of defects) {
    if (!/COMPATIBILITY\.md:\d+/.test(defect.citation ?? "")) {
      throw new TypeError("An upstream defect needs a COMPATIBILITY.md citation: " + defect.cell);
    }
    if (!Array.isArray(defect.explains) || defect.explains.length === 0) {
      throw new TypeError(
        "An upstream defect must name the assertions it explains: " + defect.cell,
      );
    }
    const { reproduces } = defect;
    if (!Array.isArray(reproduces) || reproduces.length === 0) {
      throw new TypeError(
        "An upstream defect must name the assertions that reproduce it: " + defect.cell,
      );
    }
    if (reproduces.some((name) => defect.explains.includes(name))) {
      throw new TypeError(
        "An assertion that reproduces a defect cannot be one it explains: " + defect.cell,
      );
    }
  }
}

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * What the peer's capabilities say of a cell: `{ omitted: reason }` when the
 * peer cannot run it, `{ unknown: detail }` when the document does not have
 * the shape the pinned images print (docs/CAPABILITIES.md:126-150), or `{}`.
 * That shape is a `versions` object whose entries each name both roles with
 * a boolean `supported` and `sends` and `handles` arrays, and a `features`
 * object of booleans. Only an explicit `supported: false` or feature
 * `false`, a version absent from `versions`, or a driven action absent from
 * its list, is an omission: a format the harness does not know must never
 * read as one. An explicit `supported: false` is read before `features`,
 * `sends` and `handles`: a role the peer declares unsupported need not carry
 * its lists or the features, and is a declared omission, not an unknown
 * format.
 */
function peerSupport(cell, capabilities) {
  const role = capabilityRole[cell.peerRole];
  const { version } = cell;
  const { versions } = capabilities;
  if (!isRecord(versions)) return { unknown: "no versions object" };
  if (!Object.hasOwn(versions, version)) {
    return { omitted: "peer capabilities omit " + role + " " + version };
  }
  const entry = versions[version];
  if (!isRecord(entry)) return { unknown: "version " + version + " is not an object" };
  if (!isRecord(entry[role])) return { unknown: "version " + version + " has no " + role };
  const { supported } = entry[role];
  if (typeof supported !== "boolean") {
    return { unknown: role + " " + version + " has no boolean supported" };
  }
  if (!supported) return { omitted: "peer capabilities omit " + role + " " + version };
  if (cell.feature !== undefined) {
    const flag = isRecord(entry.features) ? entry.features[cell.feature] : undefined;
    if (typeof flag !== "boolean") {
      return { unknown: "version " + version + " has no boolean features." + cell.feature };
    }
    if (!flag) {
      return {
        omitted: "peer capabilities declare features." + cell.feature + " false for " + version,
      };
    }
    return {};
  }
  for (const [list, actions] of Object.entries(drivenActions[cell.peerRole])) {
    const declared = entry[role][list];
    if (!Array.isArray(declared)) {
      return { unknown: role + " " + version + " has no " + list + " array" };
    }
    const missing = actions.find((action) => !declared.includes(action));
    if (missing !== undefined) {
      return {
        omitted: "peer capabilities omit " + missing + " from " + role + " " + version + " " + list,
      };
    }
  }
  return {};
}

/**
 * Decides the status of one cell.
 *
 * `observation` is `{ attempted: false, capabilities? }` for a cell the run
 * did not launch, where `capabilities` is the peer's parsed
 * `print-capabilities` (undefined when it was not queried, null when it could
 * not be read). An attempted cell is `{ attempted: true, peerExits, ready,
 * timedOut, sdkLaunched, sdk: { exitCode, signal }, assertions: [{ name, ok }] }`.
 *
 * Every failure signal wins over an unsupported status and over a listed
 * defect, so nothing that went wrong is reported as unsupported. A peer exit 5
 * is unsupported only when nothing else failed: once the peer exits 5 the
 * orchestrator must stop and must not launch the SDK, whose connection
 * failure would otherwise turn the 5 into a failure. The contract has the 5
 * before any network access, so a 5 once the SDK was launched (`sdkLaunched`)
 * is a failure.
 *
 * @returns {{ status: string, reasons: string[] }}
 */
export function classify(cell, observation, lists = { sdkLimitations, upstreamDefects }) {
  checkLists(lists);
  const limitation = lists.sdkLimitations.find((entry) => entry.cell === cell.id);
  const defect = lists.upstreamDefects.find((entry) => entry.cell === cell.id);

  if (!observation.attempted) {
    const { capabilities } = observation;
    if (capabilities !== undefined) {
      if (capabilities === null || typeof capabilities !== "object") {
        return { status: statuses.fail, reasons: ["peer capabilities could not be read"] };
      }
      const support = peerSupport(cell, capabilities);
      if (support.unknown !== undefined) {
        return {
          status: statuses.fail,
          reasons: ["peer capabilities have an unknown shape: " + support.unknown],
        };
      }
      if (support.omitted !== undefined) {
        return { status: statuses.unsupportedByPeer, reasons: [support.omitted] };
      }
    }
    if (limitation) {
      return { status: statuses.unsupportedBySdk, reasons: [limitation.reason] };
    }
    return { status: statuses.notTested, reasons: [] };
  }

  const peerExits = observation.peerExits ?? [];
  const exitedUnsupported = peerExits.includes(unsupportedExit);
  const stoppedUnsupported = exitedUnsupported && observation.sdkLaunched !== true;
  const assertions = observation.assertions ?? [];
  const failures = [];
  for (const code of peerExits) {
    if (code !== 0 && code !== unsupportedExit) failures.push("peer exited " + code);
  }
  if (exitedUnsupported && !stoppedUnsupported) {
    failures.push("peer exited " + unsupportedExit + " after the SDK was launched");
  }
  if (observation.timedOut) failures.push("timed out");
  if (!stoppedUnsupported && observation.ready !== true) {
    failures.push("peer readiness file missing");
  }
  const { sdk } = observation;
  if (sdk === undefined) {
    if (!stoppedUnsupported) failures.push("SDK process did not report");
  } else if (sdk.exitCode !== 0 || sdk.signal) {
    failures.push("SDK exited " + (sdk.signal ?? sdk.exitCode));
  }
  if (!stoppedUnsupported && assertions.length === 0) failures.push("nothing was asserted");
  const failed = assertions.filter(({ ok }) => ok !== true).map(({ name }) => name);
  const explained = new Set(defect?.explains ?? []);
  for (const name of failed) {
    if (!explained.has(name)) failures.push("assertion failed: " + name);
  }
  // A failed reproduction is already listed above; an absent one is not.
  for (const name of defect?.reproduces ?? []) {
    if (!assertions.some((entry) => entry.name === name)) {
      failures.push("defect not reproduced: " + name);
    }
  }

  if (failures.length > 0) return { status: statuses.fail, reasons: failures };
  if (stoppedUnsupported) {
    return { status: statuses.unsupportedByPeer, reasons: ["peer exited " + unsupportedExit] };
  }
  if (defect) {
    return {
      status: statuses.knownUpstreamDefect,
      reasons: [defect.summary + " (" + defect.citation + ")", ...failed],
    };
  }
  return { status: statuses.pass, reasons: [] };
}

/** One assertion per expected event name, by its `event` field. */
export function eventAssertions(label, events, names) {
  return names.map((name) => ({
    name: label + " emits " + name,
    ok: events.some((event) => event?.event === name),
  }));
}

/**
 * Asserts on raw data that two records carry the same message id (and the
 * same action when both name one), before normalisation strips the ids.
 */
export function correlateMessageIds(name, left, right) {
  const id = left?.messageId;
  const ok =
    typeof id === "string" &&
    id !== "" &&
    right?.messageId === id &&
    (left.action === undefined || right.action === undefined || left.action === right.action);
  return { name: name + " message ids correlate", ok };
}

// Values that change between two runs of the same pins: their keys stay, so
// the shape of the committed evidence is still checked.
const placeholders = new Map([
  ["time", "<time>"],
  ["timestamp", "<time>"],
  ["currentTime", "<time>"],
  ["elapsedMs", "<duration>"],
  ["durationMs", "<duration>"],
  ["messageId", "<message-id>"],
  ["uniqueId", "<message-id>"],
  ["connectionId", "<connection-id>"],
  ["runId", "<run-id>"],
  ["port", "<port>"],
  ["remote", "<remote>"],
]);
export const volatileKeys = Object.freeze([...placeholders.keys(), "url"]);

function scrub(value) {
  if (Array.isArray(value)) return value.map(scrub);
  if (value === null || typeof value !== "object") return value;
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (placeholders.has(key)) {
      result[key] = placeholders.get(key);
    } else if (key === "url" && typeof entry === "string") {
      result[key] = entry.replace(/^(wss?:\/\/[^/]*?):\d+/, "$1:<port>");
    } else {
      result[key] = scrub(entry);
    }
  }
  return result;
}

const sides = ["sdk", "peer"];

/**
 * The committed form of one cell's run. `records` is the merged stream of
 * `{ side: "sdk" | "peer", value }` as read from both processes; each side
 * keeps its own order, so how the two interleaved does not matter.
 */
export function normaliseEvidence({ cell, status, reasons, records }) {
  const bySide = { sdk: [], peer: [] };
  for (const { side, value } of records) {
    if (!sides.includes(side)) throw new TypeError("Unknown evidence side: " + side);
    bySide[side].push(scrub(value));
  }
  const { id, sdkRole, peer, peerRole, version, profile, runtime, feature, scenario } = cell;
  return {
    cell: {
      id,
      sdkRole,
      peer,
      peerRole,
      version,
      profile,
      runtime,
      ...(feature === undefined ? {} : { feature }),
      ...(scenario === undefined ? {} : { scenario }),
    },
    status,
    reasons: [...reasons],
    sdk: bySide.sdk,
    peer: bySide.peer,
  };
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .toSorted()
      .map((key) => [key, sortKeys(value[key])]),
  );
}

/** JSON with keys sorted at every depth, two-space indent, final newline. */
export function stableStringify(value) {
  return JSON.stringify(sortKeys(value), null, 2) + "\n";
}
