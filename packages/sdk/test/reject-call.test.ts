import { describe, expect, it } from "vite-plus/test";
import { isRejection, rejectCall } from "../src/rpc/rejection.js";

describe("rejectCall", () => {
  it("gives a frozen rejection that carries what it was given", () => {
    const details = { limit: 3 };
    const rejection = rejectCall("NotSupported", "not here", details);
    expect(rejection).toEqual({
      kind: "rejection",
      code: "NotSupported",
      description: "not here",
      details: { limit: 3 },
    });
    expect(rejection.details).toBe(details);
    expect(Object.isFrozen(rejection)).toBe(true);
    expect(isRejection(rejection)).toBe(true);
  });

  it("has no description and no details by default", () => {
    expect(rejectCall("GenericError")).toEqual({
      kind: "rejection",
      code: "GenericError",
      description: "",
      details: {},
    });
  });

  it("gives a new rejection each time, whose details are its own", () => {
    const [first, second] = [rejectCall("GenericError"), rejectCall("GenericError")];
    expect(first).not.toBe(second);
    expect(first.details).not.toBe(second.details);
  });

  it("checks nothing of what it is given", () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const build = rejectCall as (...given: unknown[]) => unknown;
    for (const given of [[], [null, null, null], [1, Symbol("text"), proxy], [proxy, proxy]]) {
      expect(isRejection(build(...given))).toBe(true);
    }
  });
});

describe("isRejection", () => {
  it("refuses an object of the same shape, a copy and an heir", () => {
    const rejection = rejectCall("SecurityError", "no", {});
    const forged = { kind: "rejection", code: "SecurityError", description: "no", details: {} };
    expect(isRejection(forged)).toBe(false);
    expect(isRejection({ ...rejection })).toBe(false);
    expect(isRejection(Object.create(rejection))).toBe(false);
    expect(isRejection(new Proxy(rejection, {}))).toBe(false);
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
      expect(isRejection(value)).toBe(false);
    }
  });
});
