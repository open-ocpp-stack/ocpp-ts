import { describe, expect, it } from "vite-plus/test";

import type { Version } from "../src/model/index.js";
import { authorizationCodes, categoryCodes } from "../src/validation/codes.js";
import { rpcErrorCodes, versionRules } from "../src/wire/frames.js";

const versions = Object.keys(rpcErrorCodes) as Version[];

// The wire table (J16 §4.2.3 Table 7, P4-201 §4.3 Table 8, P4-21 §4.3 Table 9)
// is the single source of the RPC error code vocabulary.
// ADR 0008: the derived 1.2 and 1.5 bindings follow OCPP-J 1.6, with no copy to drift.
describe.each(["1.2", "1.5"] as const)("the derived OCPP %s binding", (version) => {
  it("shares the OCPP 1.6 wire tables", () => {
    expect(rpcErrorCodes[version]).toBe(rpcErrorCodes["1.6"]);
    expect(versionRules[version]).toBe(versionRules["1.6"]);
  });

  it("shares the OCPP 1.6 validation code tables", () => {
    expect(categoryCodes[version]).toBe(categoryCodes["1.6"]);
    expect(authorizationCodes[version]).toBe(authorizationCodes["1.6"]);
  });
});

describe("validation error codes", () => {
  it("cover every version of the RPC error code table", () => {
    expect(Object.keys(categoryCodes).sort()).toEqual([...versions].sort());
    expect(Object.keys(authorizationCodes).sort()).toEqual([...versions].sort());
  });

  for (const version of versions) {
    const codes: readonly string[] = rpcErrorCodes[version];

    it("map every category to a " + version + " RPC error code", () => {
      for (const [category, code] of Object.entries(categoryCodes[version])) {
        expect(codes, category).toContain(code);
      }
    });

    it("map every authorization reason to a " + version + " RPC error code", () => {
      for (const [reason, code] of Object.entries(authorizationCodes[version])) {
        expect(codes, reason).toContain(code);
      }
    });
  }
});
