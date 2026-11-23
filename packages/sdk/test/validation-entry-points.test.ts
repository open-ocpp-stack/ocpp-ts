import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { actionCatalog } from "../src/model/index.js";
import type { Version } from "../src/model/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";

interface ManifestFile {
  readonly path: string;
  readonly version: Version;
}

const readManifest = (directory: string) =>
  JSON.parse(readFileSync(new URL(`../${directory}/manifest.json`, import.meta.url), "utf8")) as {
    readonly files: readonly ManifestFile[];
  };
const manifests = {
  schemas: readManifest("schemas"),
  "derived-schemas": readManifest("derived-schemas"),
};

const readSchema = (path: string): unknown =>
  JSON.parse(
    readFileSync(new URL("../" + path.replace("packages/sdk/", ""), import.meta.url), "utf8"),
  );

const sets = [
  { version: "1.2", directory: "derived-schemas", folder: "v12", set: v12 },
  { version: "1.5", directory: "derived-schemas", folder: "v15", set: v15 },
  { version: "1.6", directory: "schemas", folder: "v16", set: v16 },
  { version: "2.0.1", directory: "schemas", folder: "v201", set: v201 },
  { version: "2.1", directory: "schemas", folder: "v21", set: v21 },
] as const;

const divergences = JSON.parse(
  readFileSync(new URL("../../../normative/legacy-divergences.json", import.meta.url), "utf8"),
) as { readonly rules: readonly { readonly version: Version }[] };

const actionsOf = (version: Version, kind: "CALL" | "SEND"): string[] =>
  Object.entries(actionCatalog[version])
    .filter(([, routes]) => routes[kind].length > 0)
    .map(([action]) => action)
    .sort();

function isDeepFrozen(value: unknown): boolean {
  if (typeof value !== "object" || value === null) {
    return true;
  }
  return Object.isFrozen(value) && Object.values(value).every(isDeepFrozen);
}

describe("per-version schema sets", () => {
  it("cover every catalog version", () => {
    expect(sets.map(({ version }) => version)).toEqual(Object.keys(actionCatalog));
  });

  for (const { version, directory, folder, set } of sets) {
    describe(folder, () => {
      const requestStem = (action: string): string =>
        version.startsWith("1.") ? action : action + "Request";

      it("carries its version", () => {
        expect(set.version).toBe(version);
      });

      it("keys requests and responses by CALL action and send by SEND action", () => {
        expect(Object.keys(set.request).sort()).toEqual(actionsOf(version, "CALL"));
        expect(Object.keys(set.response).sort()).toEqual(actionsOf(version, "CALL"));
        expect(Object.keys(set.send).sort()).toEqual(actionsOf(version, "SEND"));
      });

      it("uses every schema of its version exactly once, unchanged", () => {
        const used = [
          ...Object.entries(set.request).map(([action, schema]) => [
            `${requestStem(action)}.json`,
            schema,
          ]),
          ...Object.entries(set.response).map(([action, schema]) => [
            `${action}Response.json`,
            schema,
          ]),
          ...Object.entries(set.send).map(([action, schema]) => [`${action}.json`, schema]),
        ] as const;
        const prefix = `packages/sdk/${directory}/${folder}/`;
        expect(used.map(([file]) => prefix + file).sort()).toEqual(
          manifests[directory].files
            .filter((file) => file.version === version)
            .map(({ path }) => path)
            .sort(),
        );
        for (const [file, schema] of used) {
          expect(schema).toEqual(readSchema(prefix + file));
        }
      });

      it("carries the divergence rules of its version, unchanged and deeply frozen", () => {
        const rules = divergences.rules
          .filter((rule) => rule.version === version)
          .map(({ version: _version, ...rule }) => rule);
        const legacy = version === "1.2" || version === "1.5";
        expect(rules.length > 0).toBe(legacy);
        expect(Object.hasOwn(set, "divergences")).toBe(legacy);
        expect(set.divergences ?? []).toEqual(rules);
        expect(isDeepFrozen(set.divergences)).toBe(true);
      });

      it("is deeply frozen", () => {
        expect(isDeepFrozen(set)).toBe(true);
        expect(() => {
          (set.request as Record<string, unknown>)["Unknown"] = {};
        }).toThrow(TypeError);
      });
    });
  }

  it("keeps the 2.1 SEND schema out of the earlier versions", () => {
    expect(Object.keys(v12.send)).toEqual([]);
    expect(Object.keys(v15.send)).toEqual([]);
    expect(Object.keys(v16.send)).toEqual([]);
    expect(Object.keys(v201.send)).toEqual([]);
    expect(Object.keys(v21.send)).toEqual(["NotifyPeriodicEventStream"]);
  });
});
