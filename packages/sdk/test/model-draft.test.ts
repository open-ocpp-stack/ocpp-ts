import { expect, it } from "vite-plus/test";
import { isNonEmpty } from "../src/model/index.js";

it.each([
  [[], false],
  [[undefined], true],
  [[1, 2], true],
])("tells whether %j has an item", (items, expected) => {
  expect(isNonEmpty(items)).toBe(expected);
});
