// The functions of a simulator or a test peer have an entry point apart (ADR 0023): the
// root and `/rpc`, which a product imports, export none of them.
import { expect, it } from "vite-plus/test";

import * as root from "../src/index.js";
import * as rpc from "../src/rpc/index.js";
import * as testing from "../src/rpc/testing.js";

it("exports what relaxes a session, and nothing else exports it", () => {
  const names = Object.keys(testing).sort();
  expect(names).toEqual([
    "claimFrames",
    "noReply",
    "onInvalidCall",
    "sendRaw",
    "submitUnchecked",
    "uncheckedCallError",
    "uncheckedResponse",
  ]);
  for (const entry of [root, rpc]) {
    expect(names.filter((name) => name in entry)).toEqual([]);
  }
});
