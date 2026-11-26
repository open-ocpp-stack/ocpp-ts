import { describe, expect, it } from "vite-plus/test";

import { createHistory } from "../src/rpc/history.js";

describe("id history", () => {
  it("gives the purpose of a recorded id", () => {
    const history = createHistory<string>(2);
    history.record("a", "call");
    expect(history.get("a")).toBe("call");
    expect(history.has("a")).toBe(true);
    expect(history.get("b")).toBeUndefined();
    expect(history.has("b")).toBe(false);
  });

  it("forgets the oldest id one beyond its capacity", () => {
    const history = createHistory<number>(2);
    history.record("a", 1);
    history.record("b", 2);
    expect(history.has("a")).toBe(true);
    history.record("c", 3);
    expect([..."abc"].map((id) => history.get(id))).toEqual([undefined, 2, 3]);
  });

  it("replaces the purpose of an id, which becomes the newest", () => {
    const history = createHistory<number>(2);
    history.record("a", 1);
    history.record("b", 2);
    history.record("a", 3);
    history.record("c", 4);
    expect([..."abc"].map((id) => history.get(id))).toEqual([3, undefined, 4]);
  });

  it("forgets a deleted id, which leaves room for one more", () => {
    const history = createHistory<number>(2);
    history.record("a", 1);
    history.record("b", 2);
    history.delete("b");
    history.delete("z");
    expect(history.has("b")).toBe(false);
    history.record("c", 3);
    expect([..."abc"].map((id) => history.get(id))).toEqual([1, undefined, 3]);
  });

  it("holds 256 ids by default", () => {
    const history = createHistory<number>();
    for (let id = 0; id < 256; id += 1) history.record(String(id), id);
    expect(history.has("0")).toBe(true);
    history.record("256", 256);
    expect(history.has("0")).toBe(false);
    expect(history.has("1")).toBe(true);
  });

  it.each([0, -1, 1.5, Number.NaN, Infinity])("refuses a capacity of %s", (capacity) => {
    expect(() => createHistory(capacity)).toThrow(RangeError);
  });
});
