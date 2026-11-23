import { describe, expect, it } from "vite-plus/test";
import { decodeFrame, encodeFrame, isRpcErrorCode, rpcErrorCodes } from "../src/index.js";
import type { Version } from "../src/index.js";
import { legacy, modern, versions } from "./wire-versions.js";

describe("isRpcErrorCode", () => {
  it.each(versions)("accepts every code of the %s table", (version) => {
    for (const code of rpcErrorCodes[version]) expect(isRpcErrorCode(version, code)).toBe(true);
  });

  // J16 §4.2.3 Table 7 keeps the misspellings (J16E §5.1/§5.2).
  it.each(["FormationViolation", "OccurenceConstraintViolation"])(
    "accepts the 1.x-only spelling %s on 1.x only",
    (code) => {
      for (const version of legacy) expect(isRpcErrorCode(version, code)).toBe(true);
      for (const version of modern) expect(isRpcErrorCode(version, code)).toBe(false);
    },
  );

  // P4-201 §4.3 Table 8, P4-21 §4.3 Table 9.
  it.each(["FormatViolation", "OccurrenceConstraintViolation", "RpcFrameworkError"])(
    "accepts the 2.x-only code %s on 2.x only",
    (code) => {
      for (const version of legacy) expect(isRpcErrorCode(version, code)).toBe(false);
      for (const version of modern) expect(isRpcErrorCode(version, code)).toBe(true);
    },
  );

  it.each(versions)("refuses unknown and miscased strings on %s", (version) => {
    for (const code of ["", "Bogus", "genericerror", "GenericError "]) {
      expect(isRpcErrorCode(version, code)).toBe(false);
    }
  });

  it("throws TypeError on an unknown version", () => {
    expect(() => isRpcErrorCode("3.0" as Version, "GenericError")).toThrow(TypeError);
  });

  it.each(legacy)("lets a decoded %s CALLERROR be re-encoded once narrowed", (version) => {
    const raw = '[4,"1","FormationViolation","Bad JSON",{}]';
    const decoded = decodeFrame(raw, { version });
    if (!decoded.ok || decoded.frame[0] !== 4) throw new Error("expected a CALLERROR");
    const [type, messageId, code, description, details] = decoded.frame;
    if (!isRpcErrorCode(version, code)) throw new Error("expected a 1.x code");
    expect(encodeFrame([type, messageId, code, description, details], { version })).toEqual({
      ok: true,
      raw,
    });
  });

  it("lets a decoded CALLERROR be re-encoded once its code is narrowed", () => {
    const raw = '[4,"1","FormatViolation","Bad JSON",{}]';
    const decoded = decodeFrame(raw, { version: "2.1" });
    if (!decoded.ok || decoded.frame[0] !== 4) throw new Error("expected a CALLERROR");
    const [type, messageId, code, description, details] = decoded.frame;
    if (!isRpcErrorCode("2.1", code)) throw new Error("expected a 2.1 code");
    expect(encodeFrame([type, messageId, code, description, details], { version: "2.1" })).toEqual({
      ok: true,
      raw,
    });
  });
});
