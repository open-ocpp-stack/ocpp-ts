import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { checkProvenance } from "../../../scripts/provenance.mjs";

const root = new URL("../../../", import.meta.url);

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

  it("requires a redistribution notice", async () => {
    await rm(join(fixture, "packages/sdk/provenance/NOTICE.md"));
    await expect(checkProvenance(fixture)).rejects.toThrow(/NOTICE\.md/);
  });

  it("rejects a changed archive digest", async () => {
    const path = join(fixture, "packages/sdk/provenance/sources.json");
    const sources = JSON.parse(await readFile(path, "utf8"));
    sources.releases[0].archive.sha256 = "0".repeat(64);
    await writeFile(path, JSON.stringify(sources));
    await expect(checkProvenance(fixture)).rejects.toThrow(/source digest/);
  });

  it("rejects a stale matrix", async () => {
    const path = join(fixture, "packages/sdk/provenance/capabilities.json");
    const matrix = JSON.parse(await readFile(path, "utf8"));
    matrix.bindings[0].actions.station.CALL.pop();
    await writeFile(path, JSON.stringify(matrix));
    await expect(checkProvenance(fixture)).rejects.toThrow(/matrix is stale/);
  });

  it("requires a reviewed direction for every inventoried action", async () => {
    const path = join(fixture, "normative/directions.json");
    const rules = JSON.parse(await readFile(path, "utf8"));
    rules.bindings[0].rules[0].actions = [];
    await writeFile(path, JSON.stringify(rules));
    await expect(checkProvenance(fixture)).rejects.toThrow(/No direction rule/);
  });
});
