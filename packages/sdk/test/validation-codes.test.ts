import { describe, expect, it } from "vite-plus/test";

import type { Version } from "../src/model/index.js";
import { authorizationCodes, categoryCodes } from "../src/validation/codes.js";
import { rpcErrorCodes } from "../src/wire/frames.js";

const versions = Object.keys(rpcErrorCodes) as Version[];

// The wire table (J16 §4.2.3 Table 7, P4-201 §4.3 Table 8, P4-21 §4.3 Table 9)
// is the single source of the RPC error code vocabulary.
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
