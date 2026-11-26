import { describe, expect, it } from "vite-plus/test";
import { isCallError, callError } from "../src/rpc/call-error.js";

describe("callError", () => {
  it("gives a frozen call error that carries what it was given", () => {
    const details = { limit: 3 };
    const refusal = callError("NotSupported", "not here", details);
    expect(refusal).toEqual({
      kind: "call-error",
      code: "NotSupported",
      description: "not here",
      details: { limit: 3 },
    });
    expect(refusal.details).toBe(details);
    expect(Object.isFrozen(refusal)).toBe(true);
    expect(isCallError(refusal)).toBe(true);
  });

  it("has no description and no details by default", () => {
    expect(callError("GenericError")).toEqual({
      kind: "call-error",
      code: "GenericError",
      description: "",
      details: {},
    });
  });

  it("gives a new call error each time, whose details are its own", () => {
    const [first, second] = [callError("GenericError"), callError("GenericError")];
    expect(first).not.toBe(second);
    expect(first.details).not.toBe(second.details);
  });

  it("checks nothing of what it is given", () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const build = callError as (...given: unknown[]) => unknown;
    for (const given of [[], [null, null, null], [1, Symbol("text"), proxy], [proxy, proxy]]) {
      expect(isCallError(build(...given))).toBe(true);
    }
  });
});

describe("isCallError", () => {
  it("refuses an object of the same shape, a copy and an heir", () => {
    const refusal = callError("SecurityError", "no", {});
    const forged = { kind: "call-error", code: "SecurityError", description: "no", details: {} };
    expect(isCallError(forged)).toBe(false);
    expect(isCallError({ ...refusal })).toBe(false);
    expect(isCallError(Object.create(refusal))).toBe(false);
    expect(isCallError(new Proxy(refusal, {}))).toBe(false);
  });

  it("never throws, whatever the value", () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const hostile = new Proxy(
      {},
      {
        get: () => {
          throw new Error("read");
        },
        getPrototypeOf: () => {
          throw new Error("prototype");
        },
        has: () => {
          throw new Error("has");
        },
      },
    );
    const values = [undefined, null, 0, Number.NaN, "", true, 1n, Symbol("s"), Symbol.for("s")];
    for (const value of [...values, () => {}, [], proxy, hostile, Object.create(null)]) {
      expect(isCallError(value)).toBe(false);
    }
  });
});
