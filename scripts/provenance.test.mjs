import assert from "node:assert/strict";
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vite-plus/test";
import { checkSchemas } from "./provenance.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const schemas = "packages/sdk/schemas";

async function withCopy(run) {
  const directory = await mkdtemp(join(tmpdir(), "ocpp-ts-schemas-"));
  try {
    await cp(join(root, schemas), join(directory, schemas), { recursive: true });
    await run(join(directory, schemas), directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("accepts the vendored schemas listed in the manifest", async () => {
  await withCopy(async (_schemas, directory) => {
    const manifest = await checkSchemas(directory);
    assert.equal(manifest.files.length, 56 + 128 + 181);
  });
});

test("rejects a modified schema", async () => {
  await withCopy(async (directory, copy) => {
    await appendFile(join(directory, "v201/BootNotificationRequest.json"), "\n");
    await assert.rejects(checkSchemas(copy), /SHA-256 mismatch.*BootNotificationRequest\.json/);
  });
});

test("rejects a schema missing from the manifest", async () => {
  await withCopy(async (directory, copy) => {
    await writeFile(join(directory, "v21/Unlisted.json"), "{}");
    await assert.rejects(checkSchemas(copy), /Unlisted\.json/);
  });
});

test("rejects a manifest entry without its schema", async () => {
  await withCopy(async (directory, copy) => {
    await rm(join(directory, "v16/Authorize.json"));
    await assert.rejects(checkSchemas(copy), /v16\/Authorize\.json/);
  });
});

test("requires the schema notice", async () => {
  await withCopy(async (directory, copy) => {
    await rm(join(directory, "NOTICE.md"));
    await assert.rejects(checkSchemas(copy), /NOTICE\.md/);
  });
});

test("rejects a manifest entry whose size differs", async () => {
  await withCopy(async (directory, copy) => {
    const path = join(directory, "manifest.json");
    const manifest = JSON.parse(await readFile(path, "utf8"));
    const entry = manifest.files.find((file) => file.path.endsWith("v21/HeartbeatRequest.json"));
    entry.size += 1;
    await writeFile(path, JSON.stringify(manifest, null, 2) + "\n");
    await assert.rejects(checkSchemas(copy), /Size mismatch.*HeartbeatRequest\.json/);
  });
});
