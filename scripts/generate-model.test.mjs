import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vite-plus/test";
import { checkModel, generateModel } from "./generate-model.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = "packages/sdk/src/model/generated/actions.ts";

async function withCopy(run) {
  const directory = await mkdtemp(join(tmpdir(), "ocpp-ts-generate-model-"));
  try {
    await cp(join(root, "normative"), join(directory, "normative"), { recursive: true });
    await cp(join(root, output), join(directory, output));
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// Two full generations of every generated file, a cost that grows as payload
// types and validation modules join the model: about 2.3 s locally on the M1
// head, and over Vitest's 5 s default on GitHub runners (about 2.4x slower).
test("generates byte-identical output on repeated runs", { timeout: 30_000 }, async () => {
  const first = await generateModel(root);
  const second = await generateModel(root);
  assert.equal(first, second);
  assert.match(first, /generated, do not edit/);
  assert.match(first, /\n$/);
  assert.doesNotMatch(first, /\n\n$/);
});

test("accepts the committed action catalog", async () => {
  await checkModel(root);
});

test("rejects a stale action catalog", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, output);
    const committed = await readFile(path, "utf8");
    await writeFile(path, committed.replace("Authorize", "Authorise"));
    await assert.rejects(checkModel(directory), /stale/);
  });
});

test("rejects an inventory action without a direction rule", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, "normative/inventory.json");
    const inventory = JSON.parse(await readFile(path, "utf8"));
    const binding = inventory.bindings.find(
      ({ version, binding }) => version === "2.0.1" && binding === "json",
    );
    binding.types.CALL = [...binding.types.CALL, "Unrouted"].sort();
    await writeFile(path, JSON.stringify(inventory, null, 2) + "\n");
    await assert.rejects(generateModel(directory), /2\.0\.1 CALL/);
  });
});

test("rejects a direction rule action missing from the inventory", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, "normative/directions.json");
    const directions = JSON.parse(await readFile(path, "utf8"));
    const binding = directions.bindings.find(
      ({ version, binding }) => version === "2.1" && binding === "json",
    );
    binding.rules[0].actions = [...binding.rules[0].actions, "Uninventoried"];
    await writeFile(path, JSON.stringify(directions, null, 2) + "\n");
    await assert.rejects(generateModel(directory), /2\.1 CALL/);
  });
});
