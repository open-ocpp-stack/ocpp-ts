import assert from "node:assert/strict";
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vite-plus/test";
import {
  checkProvenance,
  checkSchemas,
  optionalReleaseKeys,
  requiredReleaseKeys,
  supplementKeys,
} from "./provenance.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const schemas = "packages/sdk/schemas";
const provenance = "packages/sdk/provenance";
const securityArchive = "ocpp-16-security.zip";
const audit = "scripts/audit-oca-sources.py";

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

function bindingOf({ bindings }, version, binding) {
  return bindings.find((entry) => entry.version === version && entry.binding === binding);
}

// The keys of the only `name = {…}` of a Python source, read as text: the job
// that runs these tests provisions no Python. Anything but a set of distinct
// string literals is refused, so no element can be lost unnoticed.
function pythonKeys(source, name) {
  const label = `${name} in ${audit}`;
  const assignments = source.match(new RegExp(`\\b${name}\\b[^\\n=]*=(?!=)`, "g")) ?? [];
  assert.equal(assignments.length, 1, `Expected one assignment of ${label}`);
  const body = new RegExp(`^${name} = \\{([^{}]*)\\}$`, "m").exec(source)?.[1];
  assert(body !== undefined, `${label} must be a set literal`);
  const elements = body.replace(/#.*/g, "").trim().replace(/,$/, "").split(",");
  const keys = elements.map((element) => {
    const key = /^"([A-Za-z]+)"$/.exec(element.trim())?.[1];
    assert(key !== undefined, `${label} must hold plain string literals, not ${element.trim()}`);
    return key;
  });
  assert.equal(new Set(keys).size, keys.length, `Duplicate key in ${label}`);
  return keys;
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

test("lists the same manifest keys in the JavaScript check and the Python audit", async () => {
  const source = await readFile(join(root, audit), "utf8");
  for (const keys of [requiredReleaseKeys, optionalReleaseKeys, supplementKeys]) {
    assert(keys.length > 0);
  }
  for (const [name, keys] of [
    ["RELEASE_KEYS", [...requiredReleaseKeys, ...optionalReleaseKeys]],
    ["SUPPLEMENT_KEYS", supplementKeys],
  ]) {
    assert.deepEqual(
      pythonKeys(source, name).sort(),
      [...keys].sort(),
      `${name} in ${audit} and the key lists of scripts/provenance.mjs differ`,
    );
  }
});

test("refuses a Python key list it cannot read whole", () => {
  assert.deepEqual(pythonKeys('KEYS = {\n    "id",  # "old"\n    "title",\n}\n', "KEYS"), [
    "id",
    "title",
  ]);
  for (const [source, message] of [
    ['OTHER_KEYS = {"id"}', /Expected one assignment of KEYS/],
    ['KEYS = {"id"}\nKEYS |= {"title"}', /Expected one assignment of KEYS/],
    ['KEYS = {"id"} | OTHER', /KEYS .* must be a set literal/],
    ["KEYS = {}", /KEYS .* must hold plain string literals/],
    ['KEYS = {"id", *OTHER}', /must hold plain string literals, not \*OTHER/],
    ["KEYS = {\"id\", 'title'}", /must hold plain string literals, not 'title'/],
    ['KEYS = {"id" "title"}', /must hold plain string literals, not "id" "title"/],
    ['KEYS = {"id", "id"}', /Duplicate key in KEYS/],
  ]) {
    assert.throws(() => pythonKeys(source, "KEYS"), message);
  }
});

test("traces every action to the specification or the supplement that publishes it", async () => {
  const [matrix, inventory] = await Promise.all(
    [`${provenance}/capabilities.json`, "normative/inventory.json"].map(async (file) =>
      JSON.parse(await readFile(join(root, file), "utf8")),
    ),
  );
  const { origins } = bindingOf(matrix, "1.6", "json");
  assert.deepEqual(Object.keys(origins), ["specification", "security-whitepaper"]);
  assert.equal(origins.specification.length, 28);
  assert.equal(origins["security-whitepaper"].length, 11);
  assert(origins.specification.includes("BootNotification"));
  assert(origins["security-whitepaper"].includes("SignCertificate"));
  for (const [version, binding, size] of [
    ["1.6", "soap", 28],
    ["2.0.1", "json", 64],
    ["2.1", "json", 91],
  ]) {
    const { CALL, SEND } = bindingOf(inventory, version, binding).types;
    assert.equal(CALL.length + SEND.length, size);
    assert.deepEqual(bindingOf(matrix, version, binding).origins, {
      specification: [...CALL, ...SEND].sort(),
    });
  }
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

function moveWhitepaperActions({ origins }) {
  origins.specification.push(...origins["security-whitepaper"].splice(0));
  origins.specification.sort();
}

// Any edit of inventory.json also makes the capability matrix stale, so each
// case pins the message of the check that owns it.
const refusedOrigins = [
  [
    "a binding without origins",
    (binding) => {
      delete binding.origins;
    },
    /OCPP 1\.6 json origins must be an object/,
  ],
  [
    "null origins",
    (binding) => {
      binding.origins = null;
    },
    /OCPP 1\.6 json origins must be an object/,
  ],
  [
    "origins that are an array",
    (binding) => {
      binding.origins = Object.values(binding.origins);
    },
    /OCPP 1\.6 json origins must be an object/,
  ],
  [
    "an origin that is null",
    ({ origins }) => {
      origins["security-whitepaper"] = null;
    },
    /Origin security-whitepaper of OCPP 1\.6 json must be an array/,
  ],
  [
    "an origin that is a string",
    ({ origins }) => {
      origins["security-whitepaper"] = "SignCertificate";
    },
    /Origin security-whitepaper of OCPP 1\.6 json must be an array/,
  ],
  [
    "an origin no supplement of the release declares",
    ({ origins }) => {
      origins["smart-charging-whitepaper"] = origins["security-whitepaper"].splice(0, 1);
    },
    /Unknown key smart-charging-whitepaper in OCPP 1\.6 json origins/,
  ],
  [
    "a supplement origin on a binding the supplement does not cover",
    (_json, inventory) => {
      const { origins } = bindingOf(inventory, "1.6", "soap");
      origins["security-whitepaper"] = origins.specification.splice(0, 1);
    },
    /Unknown key security-whitepaper in OCPP 1\.6 soap origins/,
  ],
  [
    "origins without a supplement of the release",
    (binding) => {
      moveWhitepaperActions(binding);
      delete binding.origins["security-whitepaper"];
    },
    /Missing key security-whitepaper in OCPP 1\.6 json origins/,
  ],
  [
    "origins without the specification",
    (_json, inventory) => {
      delete bindingOf(inventory, "2.1", "json").origins.specification;
    },
    /Missing key specification in OCPP 2\.1 json origins/,
  ],
  [
    "a supplement origin without any action",
    moveWhitepaperActions,
    /Origin security-whitepaper of OCPP 1\.6 json lists no action/,
  ],
  [
    "an origin listing an unknown action",
    ({ origins }) => {
      origins["security-whitepaper"].push("Unpublished");
    },
    /Unknown action Unpublished in origin security-whitepaper of OCPP 1\.6 json/,
  ],
  [
    "an action listed twice by one origin",
    ({ origins }) => {
      origins["security-whitepaper"].push("SignCertificate");
    },
    /Action SignCertificate of OCPP 1\.6 json is listed by origins security-whitepaper and security-whitepaper/,
  ],
  [
    "an action listed by two origins",
    ({ origins }) => {
      origins["security-whitepaper"].push("BootNotification");
    },
    /Action BootNotification of OCPP 1\.6 json is listed by origins specification and security-whitepaper/,
  ],
  [
    "a CALL action missing from the origins",
    ({ origins }) => {
      origins["security-whitepaper"].splice(
        origins["security-whitepaper"].indexOf("SignCertificate"),
        1,
      );
    },
    /Action SignCertificate of OCPP 1\.6 json has no origin/,
  ],
  [
    "a SEND action missing from the origins",
    (_json, inventory) => {
      const { specification } = bindingOf(inventory, "2.1", "json").origins;
      specification.splice(specification.indexOf("NotifyPeriodicEventStream"), 1);
    },
    /Action NotifyPeriodicEventStream of OCPP 2\.1 json has no origin/,
  ],
];

for (const [name, edit, message] of refusedOrigins) {
  test(`rejects ${name}`, async () => {
    await assert.rejects(
      checkEditedProvenance((directory) =>
        editJson(directory, "normative/inventory.json", (inventory) => {
          edit(bindingOf(inventory, "1.6", "json"), inventory);
        }),
      ),
      message,
    );
  });
}

test("rejects a direction rule mixing origins", async () => {
  await assert.rejects(
    checkEditedProvenance((directory) =>
      editJson(directory, "normative/directions.json", (directions) => {
        const rules = bindingOf(directions, "1.6", "json").rules.filter(
          ({ type, sender, receiver }) =>
            type === "CALL" && sender === "station" && receiver === "csms",
        );
        const ruleOf = (action) => rules.find(({ actions }) => actions.includes(action));
        const supplement = ruleOf("SignCertificate");
        const specification = ruleOf("BootNotification");
        supplement.actions = supplement.actions.filter((action) => action !== "SignCertificate");
        specification.actions = [...specification.actions, "SignCertificate"].sort();
      }),
    ),
    /Direction rule CALL station → csms of OCPP 1\.6 json mixes origins/,
  );
});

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
