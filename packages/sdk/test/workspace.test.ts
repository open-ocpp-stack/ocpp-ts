import { describe, expect, it } from "vite-plus/test";
import * as sdk from "../src/index.js";

describe("SDK workspace", () => {
  it("loads the SDK entry point as ESM", () => {
    expect(Object.prototype.toString.call(sdk)).toBe("[object Module]");
  });
});
