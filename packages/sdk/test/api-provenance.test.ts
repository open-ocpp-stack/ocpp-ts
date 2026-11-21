import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { prototypeActions } from "../src/model/index.js";
import type { Binding, Version } from "../src/model/index.js";

interface BindingCapabilities {
  readonly version: Version;
  readonly binding: Binding;
  readonly actions: {
    readonly station: { readonly CALL: readonly string[]; readonly SEND: readonly string[] };
    readonly csms: { readonly CALL: readonly string[]; readonly SEND: readonly string[] };
  };
}

const matrix = JSON.parse(
  readFileSync(new URL("../provenance/capabilities.json", import.meta.url), "utf8"),
) as { readonly bindings: readonly BindingCapabilities[] };

describe("prototype action directions in the normative matrix", () => {
  it("recognizes all four profiles and verifies every modeled action", () => {
    expect(matrix.bindings.map(({ version, binding }) => [version, binding])).toEqual([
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
