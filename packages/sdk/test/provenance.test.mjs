import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { checkProvenance } from "../../../scripts/provenance.mjs";

const root = new URL("../../../", import.meta.url);

function find(entries, version, binding) {
  const entry = entries.find((item) => item.version === version && item.binding === binding);
  expect(entry, `OCPP ${version} ${binding ?? "release"}`).toBeDefined();
  return entry;
}

function ruleOf({ rules }, sender, receiver) {
  const rule = rules.find((item) => item.sender === sender && item.receiver === receiver);
  expect(rule, `rule ${sender} to ${receiver}`).toBeDefined();
  return rule;
}

const stationCalls12 = [
  "Authorize",
  "BootNotification",
  "DiagnosticsStatusNotification",
  "FirmwareStatusNotification",
  "Heartbeat",
  "MeterValues",
  "StartTransaction",
  "StatusNotification",
  "StopTransaction",
];
const csmsCalls12 = [
  "ChangeAvailability",
  "ChangeConfiguration",
  "ClearCache",
  "GetDiagnostics",
  "RemoteStartTransaction",
  "RemoteStopTransaction",
  "Reset",
  "UnlockConnector",
  "UpdateFirmware",
];
const legacyCalls = [
  ["1.2", stationCalls12, csmsCalls12],
  [
    "1.5",
    [...stationCalls12, "DataTransfer"].sort(),
    [
      ...csmsCalls12,
      "CancelReservation",
      "DataTransfer",
      "GetConfiguration",
      "GetLocalListVersion",
      "ReserveNow",
      "SendLocalList",
    ].sort(),
  ],
];

describe("normative provenance", () => {
  let fixture;

  beforeEach(async () => {
    fixture = await mkdtemp(join(tmpdir(), "ocpp-provenance-"));
    for (const path of ["normative", "packages/sdk/provenance"]) {
      await cp(new URL(path, root), join(fixture, path), { recursive: true });
    }
  });

  afterEach(async () => {
    await rm(fixture, { recursive: true, force: true });
  });

  it("checks the generated matrix and verifies representative directions", async () => {
    const matrix = await checkProvenance(fixture);
    expect(matrix.bindings).toHaveLength(8);
    for (const { actions, binding, version } of matrix.bindings) {
      expect(actions.station.CALL).toContain("BootNotification");
      expect(actions.csms.CALL).toContain("Reset");
      expect(actions.csms.CALL).not.toContain("BootNotification");
      expect(actions.csms.CALLRESULT).toContain("BootNotification");
      if (version === "2.1" && binding === "json") {
        expect(actions.station.SEND).toEqual(["NotifyPeriodicEventStream"]);
        expect(actions.station.CALL).not.toContain("NotifyPeriodicEventStream");
        expect(actions.csms.CALLRESULT).not.toContain("NotifyPeriodicEventStream");
        expect(actions.station.CALLRESULTERROR).toContain("BootNotification");
      } else {
        expect(actions.station.SEND).toEqual([]);
      }
    }
  });

  it.each(legacyCalls)(
    "lists exactly the WSDL operations of OCPP %s by role",
    async (version, stationCalls, csmsCalls) => {
      const { bindings } = await checkProvenance(fixture);
      const unused = { CALLERROR: [], CALLRESULTERROR: [], SEND: [] };
      expect(find(bindings, version, "soap").actions).toEqual({
        station: { CALL: stationCalls, CALLRESULT: csmsCalls, ...unused },
        csms: { CALL: csmsCalls, CALLRESULT: stationCalls, ...unused },
        "local-controller": { CALL: [], CALLRESULT: [], ...unused },
      });
    },
  );

  it.each(legacyCalls)(
    "lists the same actions by role for the derived JSON binding of OCPP %s",
    async (version, stationCalls, csmsCalls) => {
      const { bindings } = await checkProvenance(fixture);
      const unused = { CALLRESULTERROR: [], SEND: [] };
      const json = find(bindings, version, "json");
      expect(json.actions).toEqual({
        station: { CALL: stationCalls, CALLRESULT: csmsCalls, CALLERROR: csmsCalls, ...unused },
        csms: { CALL: csmsCalls, CALLRESULT: stationCalls, CALLERROR: stationCalls, ...unused },
        "local-controller": { CALL: [], CALLRESULT: [], CALLERROR: [], ...unused },
      });
      expect(json.origins).toEqual({
        "derived-ocpp-j-1.6": [...new Set([...stationCalls, ...csmsCalls])].sort(),
      });
    },
  );

  it("lists DataTransfer in both directions from OCPP 1.5", async () => {
    const { bindings } = await checkProvenance(fixture);
    for (const [version, binding, listed] of [
      ["1.2", "json", false],
      ["1.2", "soap", false],
      ["1.5", "json", true],
      ["1.5", "soap", true],
    ]) {
      const { actions } = find(bindings, version, binding);
      expect(actions.station.CALL.includes("DataTransfer")).toBe(listed);
      expect(actions.csms.CALL.includes("DataTransfer")).toBe(listed);
    }
  });

  it.each([
    ["1.2", "station", "csms"],
    ["1.2", "csms", "station"],
    ["1.5", "station", "csms"],
    ["1.5", "csms", "station"],
  ])(
    "rejects an OCPP %s JSON route from %s to %s that the WSDLs do not have",
    async (version, sender, receiver) => {
      const path = join(fixture, "normative/directions.json");
      const directions = JSON.parse(await readFile(path, "utf8"));
      ruleOf(find(directions.bindings, version, "json"), sender, receiver).receiver =
        "local-controller";
      await writeFile(path, JSON.stringify(directions));
      await expect(checkProvenance(fixture)).rejects.toThrow(
        new RegExp(
          `OCPP ${version} json and soap bindings have different routes: ` +
            `only json CALL ${sender} → local-controller \\w.*, ` +
            `only soap CALL ${sender} → ${receiver} \\w`,
        ),
      );
    },
  );

  it("requires a redistribution notice", async () => {
    await rm(join(fixture, "packages/sdk/provenance/NOTICE.md"));
    await expect(checkProvenance(fixture)).rejects.toThrow(/NOTICE\.md/);
  });

  it("rejects a changed archive digest", async () => {
    const path = join(fixture, "packages/sdk/provenance/sources.json");
    const sources = JSON.parse(await readFile(path, "utf8"));
    find(sources.releases, "1.6").archive.sha256 = "0".repeat(64);
    await writeFile(path, JSON.stringify(sources));
    await expect(checkProvenance(fixture)).rejects.toThrow(/source digest/);
  });

  it("rejects a stale matrix", async () => {
    const path = join(fixture, "packages/sdk/provenance/capabilities.json");
    const matrix = JSON.parse(await readFile(path, "utf8"));
    find(matrix.bindings, "1.6", "json").actions.station.CALL.pop();
    await writeFile(path, JSON.stringify(matrix));
    await expect(checkProvenance(fixture)).rejects.toThrow(/matrix is stale/);
  });

  it("requires a reviewed direction for every inventoried action", async () => {
    const path = join(fixture, "normative/directions.json");
    const rules = JSON.parse(await readFile(path, "utf8"));
    ruleOf(find(rules.bindings, "1.6", "json"), "station", "csms").actions = [];
    await writeFile(path, JSON.stringify(rules));
    await expect(checkProvenance(fixture)).rejects.toThrow(/No direction rule/);
  });

  it.each([
    ["station", "csms"],
    ["csms", "station"],
  ])("requires a direction for the WSDL operations from %s to %s", async (sender, receiver) => {
    const path = join(fixture, "normative/directions.json");
    const rules = JSON.parse(await readFile(path, "utf8"));
    ruleOf(find(rules.bindings, "1.5", "soap"), sender, receiver).actions.pop();
    await writeFile(path, JSON.stringify(rules));
    await expect(checkProvenance(fixture)).rejects.toThrow(
      `Missing direction rule for a WSDL operation on ${receiver}`,
    );
  });
});
