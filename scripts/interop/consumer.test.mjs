import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "vite-plus/test";
import { consumerDirectory, runtimeCommands } from "./consumer.mjs";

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
  assert.equal(node.version(), process.version);
  assert.throws(() => runtimeCommands("deno"), /runtime/);
});

test("installs each runtime's consumer in a directory of its own", () => {
  assert.equal(consumerDirectory("/runs/a", "node"), join("/runs/a", "consumer-node"));
  assert.equal(consumerDirectory("/runs/a", "bun"), join("/runs/a", "consumer-bun"));
});
