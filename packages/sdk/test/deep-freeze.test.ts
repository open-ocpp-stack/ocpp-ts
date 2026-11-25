import { describe, expect, it } from "vite-plus/test";

import { deepFreeze } from "../src/model/deep-freeze.js";
import { actionCatalog, prototypeActions } from "../src/model/index.js";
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
    ["prototypeActions", prototypeActions],
    ["actionCatalog", actionCatalog],
    ["rpcErrorCodes", rpcErrorCodes],
    ["categoryCodes", categoryCodes],
    ["keywordCategories", keywordCategories],
    ["authorizationCodes", authorizationCodes],
  ])("%s is deeply frozen", (_name, data) => {
    expect(isDeepFrozen(data)).toBe(true);
  });
});
