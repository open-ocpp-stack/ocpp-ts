import assert from "node:assert/strict";
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vite-plus/test";
import { checkProvenance, checkSchemas } from "./provenance.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const schemas = "packages/sdk/schemas";
const provenance = "packages/sdk/provenance";
const securityArchive = "ocpp-16-security.zip";

async function withSources(edit) {
  const directory = await mkdtemp(join(tmpdir(), "ocpp-ts-provenance-"));
  try {
    for (const path of [provenance, "normative"]) {
      await cp(join(root, path), join(directory, path), { recursive: true });
    }
    await edit(directory);
    return await checkProvenance(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function editJson(directory, file, edit) {
  const path = join(directory, file);
  const value = JSON.parse(await readFile(path, "utf8"));
  edit(value);
  await writeFile(path, JSON.stringify(value, null, 2) + "\n");
}

function whitepaper(manifest) {
  return manifest.releases.find(({ version }) => version === "1.6").securityWhitepaper;
}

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
    assert.equal(manifest.files.length, 78 + 128 + 181);
  });
});

test("keeps the 1.6 core schemas apart from the security whitepaper schemas", async () => {
  const manifest = await checkSchemas(root);
  const v16 = manifest.files.filter(({ version }) => version === "1.6");
  const core = v16.filter(({ archive }) => archive.file === "ocpp-16.zip");
  const security = v16.filter(({ archive }) => archive.file === securityArchive);
  assert.equal(core.length, 56);
  assert(core.every((entry) => !Object.hasOwn(entry, "innerArchive")));
  assert.equal(security.length, 22);
  assert(security.every(({ innerArchive }) => innerArchive?.path === "JSON_schemas.zip"));
  assert.equal(core.length + security.length, v16.length);
});

test("accepts the pinned sources and capability matrix", async () => {
  const matrix = await checkProvenance(root);
  const json16 = matrix.bindings.find(
    ({ version, binding }) => version === "1.6" && binding === "json",
  );
  assert(json16.actions.station.CALL.includes("SignCertificate"));
  assert(json16.actions.csms.CALL.includes("InstallCertificate"));
});

test("rejects a security whitepaper archive outside the OCA download URLs", async () => {
  await assert.rejects(
    withSources((directory) =>
      editJson(directory, `${provenance}/sources.json`, (manifest) => {
        whitepaper(manifest).archive.url = "https://example.com/ocpp-16-security.zip";
      }),
    ),
    /Invalid OCA download URL for ocpp-16-security\.zip/,
  );
});

test("rejects a security whitepaper archive missing from the verified archives", async () => {
  await assert.rejects(
    withSources((directory) =>
      editJson(directory, "normative/inventory.json", (inventory) => {
        delete inventory.verifiedArchives[securityArchive];
      }),
    ),
    /Unverified OCA source digest/,
  );
});

test("requires the security whitepaper attribution", async () => {
  await assert.rejects(
    withSources(async (directory) => {
      const path = join(directory, provenance, "NOTICE.md");
      const notice = await readFile(path, "utf8");
      await writeFile(path, notice.replace("## OCPP 1.6 Security Whitepaper Edition 4\n", ""));
    }),
    /NOTICE\.md is missing ## OCPP 1\.6 Security Whitepaper Edition 4/,
  );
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
