import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { actionCatalog } from "../src/model/generated/actions.js";
import { prototypeActions } from "../src/model/index.js";
import type { Binding } from "../src/model/index.js";

const roles = ["station", "csms", "local-controller"] as const;

interface RoleCapabilities {
  readonly CALL: readonly string[];
  readonly CALLRESULT: readonly string[];
  readonly SEND: readonly string[];
}

interface BindingCapabilities {
  // The matrix covers more versions than the public Version type.
  readonly version: string;
  readonly binding: Binding;
  readonly actions: Readonly<Record<(typeof roles)[number], RoleCapabilities>>;
}

interface Route {
  readonly sender: string;
  readonly receiver: string;
}

const matrix = JSON.parse(
  readFileSync(new URL("../provenance/capabilities.json", import.meta.url), "utf8"),
) as {
  readonly inventorySha256: string;
  readonly directionRulesSha256: string;
  readonly bindings: readonly BindingCapabilities[];
};

const catalog: Readonly<
  Record<string, Readonly<Record<string, Readonly<Record<"CALL" | "SEND", readonly Route[]>>>>>
> = actionCatalog;

function actionsWhere(
  version: string,
  kind: "CALL" | "SEND",
  matches: (route: Route) => boolean,
): string[] {
  return Object.entries(catalog[version] ?? {})
    .filter(([, routes]) => routes[kind].some(matches))
    .map(([action]) => action)
    .sort();
}

describe("generated action catalog", () => {
  it("matches the role directions of every JSON binding in the capability matrix", () => {
    const json = matrix.bindings.filter(({ binding }) => binding === "json");
    // The catalog does not list the derived 1.2 and 1.5 bindings yet.
    expect(json.map(({ version }) => version)).toEqual(["1.2", "1.5", ...Object.keys(catalog)]);
    for (const { version, actions } of json.slice(2)) {
      for (const role of roles) {
        expect(actionsWhere(version, "CALL", ({ sender }) => sender === role)).toEqual(
          actions[role].CALL,
        );
        expect(actionsWhere(version, "SEND", ({ sender }) => sender === role)).toEqual(
          actions[role].SEND,
        );
        expect(actionsWhere(version, "CALL", ({ receiver }) => receiver === role)).toEqual(
          actions[role].CALLRESULT,
        );
      }
    }
  });

  it("records the fingerprints of the normative inputs in its header", () => {
    const header = readFileSync(
      new URL("../src/model/generated/actions.ts", import.meta.url),
      "utf8",
    );
    expect(header).toContain(`// inventorySha256: ${matrix.inventorySha256}\n`);
    expect(header).toContain(`// directionRulesSha256: ${matrix.directionRulesSha256}\n`);
  });
});

describe("prototype action directions in the normative matrix", () => {
  it("recognizes all eight bindings and verifies every modeled action", () => {
    expect(matrix.bindings.map(({ version, binding }) => [version, binding])).toEqual([
      ["1.2", "json"],
      ["1.2", "soap"],
      ["1.5", "json"],
      ["1.5", "soap"],
      ["1.6", "json"],
      ["1.6", "soap"],
      ["2.0.1", "json"],
      ["2.1", "json"],
    ]);

    for (const { version, binding, actions } of matrix.bindings) {
      const boot = prototypeActions.station.CALL;
      const reset = prototypeActions.csms.CALL;
      const stream = prototypeActions.station.SEND;
      expect(actions.station.CALL).toContain(boot);
      expect(actions.csms.CALL).toContain(reset);
      expect(actions.station.CALL).not.toContain(reset);
      expect(actions.csms.CALL).not.toContain(boot);
      expect(actions.station.CALL).not.toContain(stream);
      expect(actions.csms.CALL).not.toContain(stream);
      expect(actions.csms.SEND).not.toContain(stream);
      expect(actions.station.SEND.includes(stream)).toBe(version === "2.1" && binding === "json");
    }
  });
});
