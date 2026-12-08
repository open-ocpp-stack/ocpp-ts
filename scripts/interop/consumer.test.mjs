import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { runtimeCommands } from "./consumer.mjs";

test("installs the packed SDK and ws offline and launches scripts with the chosen runtime", () => {
  const node = runtimeCommands("node");
  assert.deepEqual(node.install(["/p/sdk.tgz", "/p/ws.tgz"]), {
    command: "npm",
    args: [
      "install",
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "/p/sdk.tgz",
      "/p/ws.tgz",
    ],
  });
  assert.deepEqual(node.launch("sdk-csms.mjs"), {
    command: process.execPath,
    args: ["sdk-csms.mjs"],
  });
  assert.throws(() => runtimeCommands("deno"), /runtime/);
});
