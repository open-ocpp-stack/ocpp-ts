import { describe, expect, it } from "vite-plus/test";

import { deepFreeze } from "../src/model/deep-freeze.js";
import { actionCatalog } from "../src/model/index.js";
import { authorizationCodes, categoryCodes, keywordCategories } from "../src/validation/codes.js";
import { rpcErrorCodes } from "../src/wire/index.js";
import { isDeepFrozen } from "./deep-frozen.js";

describe("deepFreeze", () => {
  it("freezes a cyclic object without overflowing the stack", () => {
    interface Node {
      self?: Node;
      child: { parent?: Node };
    }
    const node: Node = { child: {} };
    node.self = node;
    node.child.parent = node;

    expect(() => deepFreeze(node)).not.toThrow();
    expect(Object.isFrozen(node)).toBe(true);
    expect(Object.isFrozen(node.child)).toBe(true);
  });

  it("freezes a mutable child under an already frozen parent", () => {
    const value = Object.freeze({ child: { items: [{ name: "a" }] } });

    deepFreeze(value);

    expect(isDeepFrozen(value)).toBe(true);
  });

  it("freezes a value nested deeper than the call stack would allow", () => {
    // JSON.parse reads this; a recursive walk overflows the stack on it.
    const depth = 200_000;
    const value = JSON.parse("[".repeat(depth) + "{}" + "]".repeat(depth)) as unknown[];

    expect(deepFreeze(value)).toBe(value);

    let node: unknown = value;
    for (let level = 0; level < depth; level += 1) {
      expect(Object.isFrozen(node)).toBe(true);
      node = (node as unknown[])[0];
    }
    expect(Object.isFrozen(node)).toBe(true);
  });

  it("returns the value it was given", () => {
    const value = { child: {} };
    expect(deepFreeze(value)).toBe(value);
    for (const primitive of [null, undefined, "text", 1]) {
      expect(deepFreeze(primitive)).toBe(primitive);
    }
  });
});

describe("frozen data", () => {
  it.each([
    ["actionCatalog", actionCatalog],
    ["rpcErrorCodes", rpcErrorCodes],
    ["categoryCodes", categoryCodes],
    ["keywordCategories", keywordCategories],
    ["authorizationCodes", authorizationCodes],
  ])("%s is deeply frozen", (_name, data) => {
    expect(isDeepFrozen(data)).toBe(true);
  });
});
