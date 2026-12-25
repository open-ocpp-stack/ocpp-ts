import { describe, expect, it } from "vite-plus/test";
import { sameJson } from "../src/rpc/same-json.js";

const same = (one: string, other: string) => [
  sameJson(JSON.parse(one), JSON.parse(other)),
  sameJson(JSON.parse(other), JSON.parse(one)),
];

describe("two JSON values", () => {
  it.each([
    ["1.0", "1"],
    ["null", "null"],
    ['{"a":1,"b":{"c":[1,"x",null]}}', '{ "b": {"c":[1,"x",null]}, "a": 1 }'],
    ['{"__proto__":1}', '{"__proto__":1}'],
  ])("are the same: %s and %s", (one, other) => {
    expect(same(one, other)).toEqual([true, true]);
  });

  it.each([
    ["1", '"1"'],
    ["null", "{}"],
    ["[]", "{}"],
    ["[1,2]", "[2,1]"],
    ["[1]", "[1,1]"],
    ['{"a":1}', '{"a":2}'],
    ['{"a":1}', '{"b":1}'],
    ['{"a":null}', "{}"],
    ['{"toString":1}', '{"a":1}'],
    ['{"a":{"b":[0]}}', '{"a":{"b":[1]}}'],
  ])("differ: %s and %s", (one, other) => {
    expect(same(one, other)).toEqual([false, false]);
  });

  it("are compared however deep they are", () => {
    const deep = (end: string) => `${"[".repeat(100_000)}${end}${"]".repeat(100_000)}`;
    expect(same(deep("1"), deep("1"))).toEqual([true, true]);
    expect(same(deep("1"), deep("2"))).toEqual([false, false]);
  });
});
