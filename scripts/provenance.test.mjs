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

async function withCopyOf(paths, run) {
  const directory = await mkdtemp(join(tmpdir(), "ocpp-ts-provenance-"));
  try {
    for (const path of paths) {
      await cp(join(root, path), join(directory, path), { recursive: true });
    }
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function checkEditedProvenance(edit) {
  return withCopyOf([provenance, "normative"], async (directory) => {
    await edit(directory);
    return checkProvenance(directory);
  });
}

async function editJson(directory, file, edit) {
  const path = join(directory, file);
  const value = JSON.parse(await readFile(path, "utf8"));
  edit(value);
  await writeFile(path, JSON.stringify(value, null, 2) + "\n");
}

function release16(manifest) {
  return manifest.releases.find(({ version }) => version === "1.6");
}

function whitepaper(manifest) {
  return release16(manifest).supplements.find(({ id }) => id === "security-whitepaper");
}

function withCopy(run) {
  return withCopyOf([schemas], (directory) => run(join(directory, schemas), directory));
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
    checkEditedProvenance((directory) =>
      editJson(directory, `${provenance}/sources.json`, (manifest) => {
        whitepaper(manifest).archive.url = "https://example.com/ocpp-16-security.zip";
      }),
    ),
    /Invalid OCA download URL for ocpp-16-security\.zip/,
  );
});

// Any edit of sources.json also makes the capability matrix stale, so each
// case pins the message of the check that owns it.
const refusedSources = [
  [
    "an unknown release key",
    (release) => {
      release.smartChargingWhitepaper = { edition: 1, archive: { file: "x.zip" } };
    },
    /Unknown key smartChargingWhitepaper in OCPP 1\.6 release/,
  ],
  [
    "a leftover securityWhitepaper key",
    (release) => {
      release.securityWhitepaper = release.supplements[0];
    },
    /Unknown key securityWhitepaper in OCPP 1\.6 release/,
  ],
  [
    "a release without a required key",
    (release) => {
      delete release.jsonSpecification;
    },
    /Missing key jsonSpecification in OCPP 1\.6 release/,
  ],
  [
    "supplements that are not an array",
    (release) => {
      release.supplements = { "security-whitepaper": release.supplements[0] };
    },
    /OCPP 1\.6 supplements must be an array/,
  ],
  [
    "null supplements",
    (release) => {
      release.supplements = null;
    },
    /OCPP 1\.6 supplements must be an array/,
  ],
  [
    "a supplement that is not an object",
    (release) => {
      release.supplements[0] = "security-whitepaper";
    },
    /OCPP 1\.6 supplements\[0\] must be an object/,
  ],
  [
    "an unknown supplement key",
    (release) => {
      release.supplements[0].revision = "2025-04";
    },
    /Unknown key revision in OCPP 1\.6 supplements\[0\]/,
  ],
  ...["archive", "specification", "jsonSchema"].map((key) => [
    `an unknown key in the supplement ${key}`,
    (release) => {
      release.supplements[0][key].revision = "2025-04";
    },
    new RegExp(`Unknown key revision in OCPP 1\\.6 supplements\\[0\\]\\.${key}`),
  ]),
  ...["id", "title", "edition", "bindings", "archive", "specification", "jsonSchema"].map((key) => [
    `a supplement without ${key}`,
    (release) => {
      delete release.supplements[0][key];
    },
    new RegExp(`Missing key ${key} in OCPP 1\\.6 supplements\\[0\\]`),
  ]),
  [
    "a supplement schema source without its directory",
    (release) => {
      delete release.supplements[0].jsonSchema.directory;
    },
    /Missing key directory in OCPP 1\.6 supplements\[0\]\.jsonSchema/,
  ],
  [
    "an empty supplement title",
    (release) => {
      release.supplements[0].title = " ";
    },
    /OCPP 1\.6 supplements\[0\]\.title must be a non-empty string/,
  ],
  [
    "a supplement edition that is not an integer",
    (release) => {
      release.supplements[0].edition = "4";
    },
    /OCPP 1\.6 supplements\[0\]\.edition must be an integer/,
  ],
  [
    "an empty supplement archive file",
    (release) => {
      release.supplements[0].archive.file = "";
    },
    /OCPP 1\.6 supplements\[0\]\.archive\.file must be a non-empty string/,
  ],
  [
    "a supplement specification path that is not a string",
    (release) => {
      release.supplements[0].specification.path = 4;
    },
    /OCPP 1\.6 supplements\[0\]\.specification\.path must be a non-empty string/,
  ],
  [
    "a malformed supplement schema digest",
    (release) => {
      release.supplements[0].jsonSchema.sha256 = "nope";
    },
    /Invalid SHA-256 for OCPP 1\.6 supplements\[0\]\.jsonSchema/,
  ],
  [
    "a supplement id that is not kebab-case",
    (release) => {
      release.supplements[0].id = "securityWhitepaper";
    },
    /OCPP 1\.6 supplements\[0\]\.id must be kebab-case: securityWhitepaper/,
  ],
  [
    "a supplement for another binding than JSON",
    (release) => {
      release.supplements[0].bindings = ["json", "soap"];
    },
    /OCPP 1\.6 supplements\[0\]\.bindings must be \["json"\]/,
  ],
  [
    "a supplement without any binding",
    (release) => {
      release.supplements[0].bindings = [];
    },
    /OCPP 1\.6 supplements\[0\]\.bindings must be \["json"\]/,
  ],
  [
    "a duplicate supplement id",
    (release) => {
      release.supplements.push(structuredClone(release.supplements[0]));
    },
    /Duplicate supplement security-whitepaper in OCPP 1\.6/,
  ],
  [
    "an unknown supplement id",
    (release) => {
      release.supplements.push({ ...release.supplements[0], id: "smart-charging-whitepaper" });
    },
    /Unreviewed supplement smart-charging-whitepaper in OCPP 1\.6/,
  ],
  [
    "a reviewed supplement declared by another release",
    (release, manifest) => {
      manifest.releases.at(-1).supplements = [structuredClone(release.supplements[0])];
    },
    /Unreviewed supplement security-whitepaper in OCPP 2\.1/,
  ],
  [
    "a supplement edition that was not reviewed",
    (release) => {
      release.supplements[0].edition = 5;
    },
    /Unreviewed edition 5 of supplement security-whitepaper in OCPP 1\.6/,
  ],
  [
    "a release without its reviewed supplement",
    (release) => {
      delete release.supplements;
    },
    /Missing reviewed supplement security-whitepaper in OCPP 1\.6/,
  ],
  [
    "a supplement reusing a declared archive file",
    (release) => {
      release.supplements[0].archive.file = release.archive.file;
    },
    /Duplicate archive ocpp-16\.zip/,
  ],
];

for (const [name, edit, message] of refusedSources) {
  test(`rejects ${name}`, async () => {
    await assert.rejects(
      checkEditedProvenance((directory) =>
        editJson(directory, `${provenance}/sources.json`, (manifest) => {
          edit(release16(manifest), manifest);
        }),
      ),
      message,
    );
  });
}

test("rejects a security whitepaper archive missing from the verified archives", async () => {
  await assert.rejects(
    checkEditedProvenance((directory) =>
      editJson(directory, "normative/inventory.json", (inventory) => {
        delete inventory.verifiedArchives[securityArchive];
      }),
    ),
    /Unverified OCA source digest/,
  );
});

test("requires the security whitepaper attribution", async () => {
  await assert.rejects(
    checkEditedProvenance(async (directory) => {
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
