import assert from "node:assert/strict";
import {
  appendFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vite-plus/test";
import {
  archiveKeys,
  checkDerivedSchemas,
  checkDivergences,
  checkFeatureProfiles,
  checkProvenance,
  checkSchemas,
  derivedJsonOrigin,
  documentKeys,
  legacyErrataKeys,
  legacyVersions,
  optionalLegacyReleaseKeys,
  optionalReleaseKeys,
  readJson,
  releaseHeading,
  requiredLegacyReleaseKeys,
  requiredReleaseKeys,
  soapReceivers,
  supplementKeys,
  validateDivergences,
  validateFeatureProfiles,
  validateRelease,
  validateSources,
} from "./provenance.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const schemas = "packages/sdk/schemas";
const derivedSchemas = "packages/sdk/derived-schemas";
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

function readSources() {
  return readJson(root, `${provenance}/sources.json`);
}

// The shape of a release OCA publishes without JSON schema, OCPP-J
// specification, edition or errata, derived from the pinned 1.6 one.
async function legacyRelease(version) {
  const release = release16(await readSources());
  for (const key of ["edition", "jsonSpecification", "jsonSchema", "supplements"]) {
    assert(Object.hasOwn(release, key));
    delete release[key];
  }
  for (const receiver of ["csms", "station"]) {
    release.soapServices[receiver].path = `wsdl/${receiver}-${version}.wsdl`;
  }
  return { ...release, version, errata: [] };
}

// Synthetic: no legacy release declares an errata.
function legacyErrata(extra = {}) {
  return { path: "errata/errata.pdf", sha256: "0".repeat(64), revision: "2012-06", ...extra };
}

function bindingOf({ bindings }, version, binding) {
  return bindings.find((entry) => entry.version === version && entry.binding === binding);
}

function requireOneAssignment(source, name) {
  const assignments = source.match(new RegExp(`\\b${name}\\b[^\\n=]*=(?!=)`, "g")) ?? [];
  assert.equal(assignments.length, 1, `Expected one assignment of ${name} in ${audit}`);
}

// The value of the only `name = "…"` of a Python source, read as text like the
// sets below.
function pythonString(source, name) {
  requireOneAssignment(source, name);
  const value = new RegExp(`^${name} = "([^"\\\\\\n]+)"$`, "m").exec(source)?.[1];
  assert(value !== undefined, `${name} in ${audit} must be a plain string literal`);
  return value;
}

// The keys or versions of the only `name = {…}` of a Python source, read as
// text: the job that runs these tests provisions no Python. Anything but a set
// of distinct string literals is refused, so no element can be lost unnoticed.
function pythonKeys(source, name) {
  const label = `${name} in ${audit}`;
  requireOneAssignment(source, name);
  const body = new RegExp(`^${name} = \\{([^{}]*)\\}$`, "m").exec(source)?.[1];
  assert(body !== undefined, `${label} must be a set literal`);
  const elements = body.replace(/#.*/g, "").trim().replace(/,$/, "").split(",");
  const keys = elements.map((element) => {
    const key = /^"([A-Za-z][A-Za-z\d]*|\d+(?:\.\d+)+)"$/.exec(element.trim())?.[1];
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
  for (const keys of [requiredReleaseKeys, optionalReleaseKeys]) {
    assert(keys.length > 0);
  }
  for (const [name, keys] of [
    ["RELEASE_KEYS", [...requiredReleaseKeys, ...optionalReleaseKeys]],
    ["LEGACY_VERSIONS", legacyVersions],
    ["REQUIRED_LEGACY_RELEASE_KEYS", requiredLegacyReleaseKeys],
    ["OPTIONAL_LEGACY_RELEASE_KEYS", optionalLegacyReleaseKeys],
    ["LEGACY_ARCHIVE_KEYS", archiveKeys],
    ["LEGACY_DOCUMENT_KEYS", documentKeys],
    ["LEGACY_ERRATA_KEYS", legacyErrataKeys],
    ["SUPPLEMENT_KEYS", supplementKeys],
    ["SOAP_RECEIVERS", soapReceivers],
  ]) {
    assert(keys.length > 0);
    assert.deepEqual(
      pythonKeys(source, name).sort(),
      [...keys].sort(),
      `${name} in ${audit} and the key lists of scripts/provenance.mjs differ`,
    );
  }
  assert.equal(pythonString(source, "DERIVED_JSON_ORIGIN"), derivedJsonOrigin);
});

test("refuses a Python string it cannot read whole", () => {
  assert.equal(pythonString('OTHER = "x"\nORIGIN = "a-1.6"\n', "ORIGIN"), "a-1.6");
  for (const [source, message] of [
    ['OTHER_ORIGIN = "id"', /Expected one assignment of ORIGIN/],
    ['ORIGIN = "id"\nORIGIN += "x"', /Expected one assignment of ORIGIN/],
    ['ORIGIN = "id" "x"', /ORIGIN .* must be a plain string literal/],
    ['ORIGIN = "id" + OTHER', /ORIGIN .* must be a plain string literal/],
    ['ORIGIN = f"{OTHER}" "x"', /ORIGIN .* must be a plain string literal/],
    ["ORIGIN = 'id'", /ORIGIN .* must be a plain string literal/],
    ['ORIGIN = ""', /ORIGIN .* must be a plain string literal/],
    ['ORIGIN = "a\\x62"', /ORIGIN .* must be a plain string literal/],
  ]) {
    assert.throws(() => pythonString(source, "ORIGIN"), message);
  }
});

test("refuses a Python key list it cannot read whole", () => {
  assert.deepEqual(pythonKeys('KEYS = {\n    "id",  # "old"\n    "title",\n}\n', "KEYS"), [
    "id",
    "title",
  ]);
  assert.deepEqual(pythonKeys('KEYS = {"1.2", "2.0.1"}', "KEYS"), ["1.2", "2.0.1"]);
  assert.deepEqual(pythonKeys('KEYS = {"url", "sha256"}', "KEYS"), ["url", "sha256"]);
  for (const [source, message] of [
    ['OTHER_KEYS = {"id"}', /Expected one assignment of KEYS/],
    ['KEYS = {"id"}\nKEYS |= {"title"}', /Expected one assignment of KEYS/],
    ['KEYS = {"id"} | OTHER', /KEYS .* must be a set literal/],
    ["KEYS = {}", /KEYS .* must hold plain string literals/],
    ['KEYS = {"id", *OTHER}', /must hold plain string literals, not \*OTHER/],
    ["KEYS = {\"id\", 'title'}", /must hold plain string literals, not 'title'/],
    ['KEYS = {"id" "title"}', /must hold plain string literals, not "id" "title"/],
    ['KEYS = {"id", "id"}', /Duplicate key in KEYS/],
    ['KEYS = {"1.2", 1.5}', /must hold plain string literals, not 1\.5/],
    ['KEYS = {"1.2" "1.5"}', /must hold plain string literals, not "1\.2" "1\.5"/],
    ['KEYS = {"1."}', /must hold plain string literals, not "1\."/],
    ['KEYS = {"release.id"}', /must hold plain string literals, not "release\.id"/],
    ['KEYS = {"1.2", "1.2"}', /Duplicate key in KEYS/],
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
    ["1.2", "soap", 18],
    ["1.5", "soap", 24],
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
  for (const [version, size] of [
    ["1.2", 18],
    ["1.5", 24],
  ]) {
    const { CALL, SEND } = bindingOf(inventory, version, "json").types;
    assert.equal(CALL.length, size);
    assert.deepEqual(SEND, []);
    const { origins: derived } = bindingOf(matrix, version, "json");
    assert.deepEqual(derived, { [derivedJsonOrigin]: CALL });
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
    "a malformed supplement specification digest",
    (release) => {
      release.supplements[0].specification.sha256 = "nope";
    },
    /Invalid SHA-256 for OCPP 1\.6 supplements\[0\]\.specification/,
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
    "a supplement with the id of the derived origin",
    (release) => {
      release.supplements[0].id = derivedJsonOrigin;
    },
    /OCPP 1\.6 supplements\[0\]\.id must be kebab-case: derived-ocpp-j-1\.6/,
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
    "a supplement with the id of the base origin",
    (release) => {
      release.supplements[0].id = "specification";
    },
    /Unreviewed supplement specification in OCPP 1\.6/,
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
  [
    "a release without its edition",
    (release) => {
      delete release.edition;
    },
    /Missing key edition in OCPP 1\.6 release/,
  ],
  [
    "a release without any errata entry",
    (release) => {
      release.errata = [];
    },
    /Missing errata for 1\.6/,
  ],
  [
    "errata that are not an array",
    (release) => {
      release.errata = { ...release.errata };
    },
    /Missing errata for 1\.6/,
  ],
  [
    "a malformed errata digest",
    (release) => {
      release.errata[1].sha256 = "nope";
    },
    /Invalid SHA-256 for OCPP_1\.6_documentation\/ocpp-j-1\.6-errata-sheet\.pdf/,
  ],
  [
    "an errata entry without its revision",
    (release) => {
      delete release.errata[1].revision;
    },
    /Missing key revision in OCPP 1\.6 release\.errata\[1\]/,
  ],
  [
    "a release that was not reviewed",
    (release, manifest) => {
      manifest.releases.unshift({ ...structuredClone(release), version: "1.4" });
    },
    /Unreviewed OCPP release 1\.4/,
  ],
  [
    "a duplicate release",
    (release, manifest) => {
      manifest.releases.push(structuredClone(release));
    },
    /Duplicate OCPP release 1\.6/,
  ],
  [
    "a missing release",
    (_release, manifest) => {
      manifest.releases.pop();
    },
    /Missing reviewed OCPP release 2\.1/,
  ],
  [
    "a release edition that was not reviewed",
    (release) => {
      release.edition = 3;
    },
    /Unreviewed edition 3 of OCPP 1\.6/,
  ],
  [
    "a release edition that is not a number",
    (release) => {
      release.edition = "2";
    },
    /Unreviewed edition 2 of OCPP 1\.6/,
  ],
  [
    "releases out of order",
    (_release, manifest) => {
      manifest.releases.reverse();
    },
    /OCPP releases must be listed in reviewed order/,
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

test("accepts each pinned release on its own", async () => {
  const { releases } = await readSources();
  assert.equal(releases.length, 5);
  for (const release of releases) validateRelease(release);
});

// Literal on purpose: these tests also pin the legacy versions themselves.
for (const version of ["1.2", "1.5"]) {
  const label = `OCPP ${version} release`;

  test(`accepts the legacy shape of OCPP ${version} with empty errata`, async () => {
    const release = await legacyRelease(version);
    assert(Object.hasOwn(release, "soapSpecification"));
    validateRelease(release);
    delete release.soapSpecification;
    validateRelease(release);
  });

  test(`checks the errata a legacy OCPP ${version} release declares`, async () => {
    const errata = [legacyErrata()];
    const release = { ...(await legacyRelease(version)), errata };
    validateRelease(release);
    delete errata[0].revision;
    assert.throws(
      () => validateRelease(release),
      new RegExp(`Missing key revision in ${label}\\.errata\\[0\\]`),
    );
    errata[0] = legacyErrata({ sha256: "nope" });
    assert.throws(() => validateRelease(release), /Invalid SHA-256 for errata\/errata\.pdf/);
    release.errata = {};
    assert.throws(() => validateRelease(release), new RegExp(`Missing errata for ${version}`));
  });

  for (const key of ["edition", "jsonSpecification", "jsonSchema", "supplements", "revision"]) {
    test(`rejects ${key} in a legacy OCPP ${version} release`, async () => {
      const release = { ...(await legacyRelease(version)), [key]: null };
      assert.throws(() => validateRelease(release), new RegExp(`Unknown key ${key} in ${label}`));
    });
  }

  for (const key of ["archive", "specification", "errata", "soapServices"]) {
    test(`rejects a legacy OCPP ${version} release without ${key}`, async () => {
      const release = await legacyRelease(version);
      delete release[key];
      assert.throws(() => validateRelease(release), new RegExp(`Missing key ${key} in ${label}`));
    });
  }

  for (const [name, edit, message] of [
    [
      "with an unknown archive key",
      ({ archive }) => (archive.revision = "1"),
      /Unknown key revision in .* release\.archive/,
    ],
    [
      "with an archive without its URL",
      ({ archive }) => delete archive.url,
      /Missing key url in .* release\.archive/,
    ],
    [
      "with an errata without its path",
      (release) => {
        const { path: _path, ...entry } = legacyErrata();
        release.errata = [entry];
      },
      /Missing key path in .*\.errata\[0\]/,
    ],
    ...["title", "archive", "archivePath"].map((key) => [
      `with the errata key ${key}`,
      (release) => {
        const value = key === "archive" ? { ...release.archive } : "errata.pdf";
        release.errata = [legacyErrata(), legacyErrata({ [key]: value })];
      },
      new RegExp(`Unknown key ${key} in .*\\.errata\\[1\\]`),
    ]),
    [
      "without a SOAP receiver",
      ({ soapServices }) => delete soapServices.station,
      /Missing key station in .*\.soapServices/,
    ],
    [
      "with an unknown SOAP receiver",
      ({ soapServices }) => (soapServices["local-controller"] = soapServices.csms),
      /Unknown key local-controller in .*\.soapServices/,
    ],
    [
      "with SOAP services that are not an object",
      (release) => (release.soapServices = Object.values(release.soapServices)),
      /\.soapServices must be an object/,
    ],
    [
      "with an unknown SOAP service key",
      ({ soapServices }) => (soapServices.csms.revision = "1"),
      /Unknown key revision in .*\.soapServices\.csms/,
    ],
    [
      "with an empty WSDL path",
      ({ soapServices }) => (soapServices.station.path = " "),
      /\.soapServices\.station\.path must be a non-empty string/,
    ],
    ...["csms", "station"].map((receiver) => [
      `with a malformed ${receiver} WSDL digest`,
      ({ soapServices }) => (soapServices[receiver].sha256 = "nope"),
      new RegExp(`Invalid SHA-256 for .*\\.soapServices\\.${receiver}`),
    ]),
    ...["specification", "soapSpecification"].flatMap((key) => [
      [
        `with an unknown ${key} key`,
        (release) => (release[key].revision = "1"),
        new RegExp(`Unknown key revision in .*\\.${key}`),
      ],
      [
        `with a ${key} without its path`,
        (release) => delete release[key].path,
        new RegExp(`Missing key path in .*\\.${key}`),
      ],
      [
        `with a malformed ${key} digest`,
        (release) => (release[key].sha256 = "nope"),
        new RegExp(`Invalid SHA-256 for .*\\.${key}`),
      ],
      [
        `with a null ${key}`,
        (release) => (release[key] = null),
        new RegExp(`\\.${key} must be an object`),
      ],
    ]),
  ]) {
    test(`rejects a legacy OCPP ${version} release ${name}`, async () => {
      const release = await legacyRelease(version);
      edit(release);
      assert.throws(() => validateRelease(release), message);
    });
  }

  test(`rejects an edition added to the pinned OCPP ${version} release`, async () => {
    const manifest = await readSources();
    const release = manifest.releases.find((entry) => entry.version === version);
    validateSources(manifest);
    release.edition = 1;
    assert.throws(
      () => validateSources(manifest),
      new RegExp(`Unknown key edition in OCPP ${version} release`),
    );
  });

  test(`requires the reviewed OCPP ${version} release`, async () => {
    const manifest = await readSources();
    const releases = manifest.releases.filter((entry) => entry.version !== version);
    assert.equal(releases.length, manifest.releases.length - 1);
    assert.throws(
      () => validateSources({ ...manifest, releases }),
      new RegExp(`Missing reviewed OCPP release ${version}`),
    );
  });

  test(`requires the OCPP ${version} attribution`, async () => {
    await assert.rejects(
      checkEditedProvenance(async (directory) => {
        const path = join(directory, provenance, "NOTICE.md");
        const notice = await readFile(path, "utf8");
        const edited = notice.replace(`## OCPP ${version}\n`, "");
        assert.notEqual(edited, notice);
        await writeFile(path, edited);
      }),
      new RegExp(`NOTICE\\.md is missing ## OCPP ${version}$`),
    );
  });
}

for (const version of ["1.4", "1.6", "2.0.1", "2.1"]) {
  test(`rejects the legacy shape for OCPP ${version}`, async () => {
    const release = await legacyRelease(version);
    assert.throws(
      () => validateRelease(release),
      new RegExp(`Missing key edition in OCPP ${version} release`),
    );
  });
}

test("rejects the legacy shape without a version", async () => {
  const release = await legacyRelease("1.5");
  delete release.version;
  assert.throws(() => validateRelease(release), /Missing key version in OCPP undefined release/);
});

async function errataOf(version) {
  const manifest = await readSources();
  const [errata] = manifest.releases.find((release) => release.version === version).errata;
  return { manifest, errata };
}

test("pins the 2.x errata 2026-11 as the revision the SDK was reviewed against", async () => {
  for (const version of ["2.0.1", "2.1"]) {
    const { errata } = await errataOf(version);
    assert.equal(errata.revision, "2026-11");
    assert.ok(!Object.hasOwn(errata, "reviewedRevision"));
  }
});

test("accepts an errata read from its own archive only, and refuses an errata nowhere", async () => {
  const { manifest, errata } = await errataOf("2.0.1");
  delete errata.path;
  validateSources(manifest);
  delete errata.archive;
  delete errata.archivePath;
  assert.throws(
    () => validateSources(manifest),
    /Errata 2026-11 of 2\.0\.1 has no path and no archive/,
  );
});

const errataRefusals = [
  ["a null path", (errata) => (errata.path = null), /errata\[0\]\.path must be a non-empty string/],
  [
    "an empty path",
    (errata) => (errata.path = " "),
    /errata\[0\]\.path must be a non-empty string/,
  ],
  [
    "an archive without archivePath",
    (errata) => delete errata.archivePath,
    /errata\[0\] must name archive and archivePath together/,
  ],
  [
    "an archivePath without archive",
    (errata) => delete errata.archive,
    /errata\[0\] must name archive and archivePath together/,
  ],
  ["a null archive", (errata) => (errata.archive = null), /errata\[0\]\.archive must be an object/],
  [
    "an archive with a missing key",
    (errata) => delete errata.archive.url,
    /Missing key url in .*errata\[0\]\.archive/,
  ],
  [
    "an empty archivePath",
    (errata) => (errata.archivePath = ""),
    /errata\[0\]\.archivePath must be a non-empty string/,
  ],
  [
    "a reviewedRevision equal to its revision",
    (errata) => (errata.reviewedRevision = errata.revision),
    /errata\[0\]\.reviewedRevision repeats its revision/,
  ],
  [
    "an empty reviewedRevision",
    (errata) => (errata.reviewedRevision = ""),
    /errata\[0\]\.reviewedRevision must be a non-empty string/,
  ],
  ["an unknown key", (errata) => (errata.reviewed = "2026-09"), /Unknown key reviewed in/],
];

for (const [name, mutate, message] of errataRefusals) {
  test(`refuses a 2.x errata with ${name}`, async () => {
    const { manifest, errata } = await errataOf("2.0.1");
    mutate(errata);
    assert.throws(() => validateSources(manifest), message);
  });
}

test("heads the notice of a release with its edition, when it has one", () => {
  assert.equal(releaseHeading({ version: "1.5" }), "## OCPP 1.5");
  assert.equal(releaseHeading({ version: "1.6", edition: 2 }), "## OCPP 1.6 Edition 2");
});

test("requires the edition in the notice heading of a release that has one", async () => {
  await assert.rejects(
    checkEditedProvenance(async (directory) => {
      const path = join(directory, provenance, "NOTICE.md");
      const notice = await readFile(path, "utf8");
      const edited = notice.replace("## OCPP 1.6 Edition 2\n", "## OCPP 1.6\n");
      assert.notEqual(edited, notice);
      await writeFile(path, edited);
    }),
    /NOTICE\.md is missing ## OCPP 1\.6 Edition 2/,
  );
});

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
  ...legacyVersions.map((version) => [
    `the specification as the origin of the OCPP ${version} JSON binding`,
    (_json, inventory) => {
      const binding = bindingOf(inventory, version, "json");
      binding.origins = { specification: binding.types.CALL };
    },
    new RegExp(`Unknown key specification in OCPP ${version} json origins`),
  ]),
  ...legacyVersions.map((version) => [
    `the specification as a second origin of the OCPP ${version} JSON binding`,
    (_json, inventory) => {
      const { origins } = bindingOf(inventory, version, "json");
      origins.specification = origins[derivedJsonOrigin].splice(0, 1);
    },
    new RegExp(`Unknown key specification in OCPP ${version} json origins`),
  ]),
  [
    "a derived JSON binding without its origin",
    (_json, inventory) => {
      bindingOf(inventory, "1.5", "json").origins = {};
    },
    /Missing key derived-ocpp-j-1\.6 in OCPP 1\.5 json origins/,
  ],
  ...[
    ["1.2", "soap"],
    ["1.5", "soap"],
    ["1.6", "json"],
    ["1.6", "soap"],
    ["2.0.1", "json"],
    ["2.1", "json"],
  ].map(([version, binding]) => [
    `the derived origin on the OCPP ${version} ${binding} binding`,
    (_json, inventory) => {
      const { origins } = bindingOf(inventory, version, binding);
      origins[derivedJsonOrigin] = origins.specification.splice(0, 1);
    },
    new RegExp(`Unknown key derived-ocpp-j-1\\.6 in OCPP ${version} ${binding} origins`),
  ]),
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

function withoutAction(actions, removed) {
  assert(actions.includes(removed));
  return actions.filter((action) => action !== removed);
}

// Removes an action from every place that lists it for a binding, so that only
// the comparison with the other binding of the version can notice.
function removeAction(directory, version, binding, action) {
  const edit = (file, change) =>
    editJson(directory, `normative/${file}`, (value) => change(bindingOf(value, version, binding)));
  return Promise.all([
    edit("inventory.json", (entry) => {
      entry.types.CALL = withoutAction(entry.types.CALL, action);
      for (const [origin, actions] of Object.entries(entry.origins)) {
        entry.origins[origin] = withoutAction(actions, action);
      }
      const services = Object.entries(entry.receivingServices ?? {});
      for (const [receiver, actions] of services.filter(([, names]) => names.includes(action))) {
        entry.receivingServices[receiver] = withoutAction(actions, action);
      }
    }),
    edit("directions.json", ({ rules }) => {
      for (const rule of rules.filter(({ actions }) => actions.includes(action))) {
        rule.actions = withoutAction(rule.actions, action);
      }
    }),
  ]);
}

for (const version of legacyVersions) {
  for (const [binding, other] of [
    ["json", "soap"],
    ["soap", "json"],
  ]) {
    test(`rejects an action missing from the ${version} ${binding} binding`, async () => {
      await assert.rejects(
        checkEditedProvenance((directory) => removeAction(directory, version, binding, "Reset")),
        new RegExp(
          `OCPP ${version} json and soap bindings have different actions: only ${other} CALL Reset$`,
        ),
      );
    });
  }
}

test("names the differences in both directions between the bindings of a legacy version", async () => {
  await assert.rejects(
    checkEditedProvenance(async (directory) => {
      await removeAction(directory, "1.5", "json", "Reset");
      await removeAction(directory, "1.5", "soap", "ClearCache");
    }),
    /OCPP 1\.5 json and soap bindings have different actions: only json CALL ClearCache, only soap CALL Reset$/,
  );
});

test("rejects a DataTransfer that the JSON binding routes one way only", async () => {
  await assert.rejects(
    checkEditedProvenance((directory) =>
      editJson(directory, "normative/directions.json", (directions) => {
        const rule = bindingOf(directions, "1.5", "json").rules.find(
          ({ sender }) => sender === "csms",
        );
        rule.actions = withoutAction(rule.actions, "DataTransfer");
      }),
    ),
    /OCPP 1\.5 json and soap bindings have different routes: only soap CALL csms → station DataTransfer$/,
  );
});

const jsonIndexOf = ({ bindings }, version) =>
  bindings.findIndex((entry) => entry.version === version && entry.binding === "json");

for (const file of ["inventory.json", "directions.json"]) {
  for (const version of legacyVersions) {
    for (const [name, edit] of [
      ["without", (bindings, index) => bindings.splice(index, 1)],
      [
        "after the SOAP one in",
        (bindings, index) => bindings.splice(index, 2, bindings[index + 1], bindings[index]),
      ],
      ["twice in", (bindings, index) => bindings.splice(index, 0, bindings[index])],
    ]) {
      test(`rejects the ${version} JSON binding ${name} ${file}`, async () => {
        await assert.rejects(
          checkEditedProvenance((directory) =>
            editJson(directory, `normative/${file}`, (value) => {
              const index = jsonIndexOf(value, version);
              assert(index >= 0);
              edit(value.bindings, index);
            }),
          ),
          new RegExp(`normative/${file} must list the supported bindings in order`),
        );
      });
    }
  }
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

function withCopyOfDerived(run) {
  return withCopyOf([derivedSchemas, provenance, "normative"], (directory) =>
    run(join(directory, derivedSchemas), directory),
  );
}

test("accepts the derived schemas of the pinned WSDLs", async () => {
  await withCopyOfDerived(async (_derived, directory) => {
    const { files } = await checkDerivedSchemas(directory);
    assert.equal(files.filter(({ version }) => version === "1.2").length, 36);
    assert.equal(files.filter(({ version }) => version === "1.5").length, 48);
    assert.deepEqual(
      files.filter(({ members }) => members.length > 1).map(({ path }) => path),
      ["DataTransfer.json", "DataTransferResponse.json"].map(
        (name) => `${derivedSchemas}/v15/${name}`,
      ),
    );
    assert.deepEqual(
      files
        .filter((entry) => Object.hasOwn(entry, "exception"))
        .map(({ path, exception }) => [path, exception]),
      [
        [
          `${derivedSchemas}/v12/RemoteStartTransaction.json`,
          "1.2-remote-start-transaction-connector-id",
        ],
      ],
    );
  });
});

// Each file edit leaves the manifest as it is.
const refusedDerivedFiles = [
  [
    "a flipped byte in a derived schema",
    async (derived) => {
      const path = join(derived, "v15/BootNotification.json");
      const bytes = await readFile(path);
      bytes[bytes.length - 2] ^= 1;
      await writeFile(path, bytes);
    },
    /SHA-256 mismatch.*v15\/BootNotification\.json/,
  ],
  [
    "a derived schema missing from the manifest",
    (derived) => writeFile(join(derived, "v12/Unlisted.json"), "{}"),
    /Derived schemas differ.*unlisted \S*v12\/Unlisted\.json/,
  ],
  [
    "a derived manifest entry without its schema",
    (derived) => rm(join(derived, "v15/Authorize.json")),
    /Derived schemas differ.*missing \S*v15\/Authorize\.json/,
  ],
  ["derived schemas without a notice", (derived) => rm(join(derived, "NOTICE.md")), /NOTICE\.md/],
  [
    "a derived schema whose WSDL digest differs from sources.json",
    (_derived, directory) =>
      editJson(directory, `${provenance}/sources.json`, ({ releases }) => {
        const { soapServices } = releases.find(({ version }) => version === "1.5");
        soapServices.csms.sha256 = "0".repeat(64);
      }),
    /Unexpected members of \S*v15\/Authorize\.json/,
  ],
];

for (const [name, edit, message] of refusedDerivedFiles) {
  test(`rejects ${name}`, async () => {
    await withCopyOfDerived(async (derived, directory) => {
      await edit(derived, directory);
      await assert.rejects(checkDerivedSchemas(directory), message);
    });
  });
}

// A link whose target holds the listed bytes would satisfy the digest, so the
// replaced entries are moved beside the checked directory and linked back.
async function replaceByLink(path, directory) {
  const target = join(directory, "target");
  await rename(path, target);
  await symlink(target, path);
}

async function linkToNewFile(path, directory) {
  const target = join(directory, "target");
  await writeFile(target, "{}");
  await symlink(target, path);
}

async function linkToNewDirectory(path, directory) {
  const target = join(directory, "target");
  await mkdir(target);
  await symlink(target, path, "dir");
}

const symbolicLinks = [
  ["an unlisted link to a file", (version) => `${version}/Evil.wsdl`, linkToNewFile],
  ["an unlisted link to a directory", (version) => `${version}/linked`, linkToNewDirectory],
  [
    "an unlisted dangling link",
    (version) => `${version}/Dangling.json`,
    (path) => symlink("nowhere", path),
  ],
  ["a listed schema replaced by a link", (version) => `${version}/Authorize.json`, replaceByLink],
  ["a version directory replaced by a link", (version) => version, replaceByLink],
  ["a notice replaced by a link", () => "NOTICE.md", replaceByLink],
  ["a manifest replaced by a link", () => "manifest.json", replaceByLink],
];

for (const [label, check, withCopyOfFiles, version] of [
  ["vendored", checkSchemas, withCopy, "v16"],
  ["derived", checkDerivedSchemas, withCopyOfDerived, "v12"],
]) {
  for (const [name, pathOf, link] of symbolicLinks) {
    test(`rejects ${name} among the ${label} schemas`, async () => {
      await withCopyOfFiles(async (base, directory) => {
        const path = pathOf(version);
        await link(join(base, path), directory);
        await assert.rejects(
          check(directory),
          new RegExp(`schemas hold other than regular files: \\S*schemas/${path}$`, "m"),
        );
      });
    });
  }
}

// `entryOf` finds an entry by its path in the derived directory.
const refusedDerivedManifests = [
  [
    "a derived manifest of another format",
    (_entryOf, manifest) => {
      manifest.formatVersion = 2;
    },
    /2 !== 1/,
  ],
  [
    "a derived entry whose size differs",
    (entryOf) => {
      entryOf("v12/Heartbeat.json").size += 1;
    },
    /Size mismatch.*v12\/Heartbeat\.json/,
  ],
  [
    "an unknown key in a derived entry",
    (entryOf) => {
      entryOf("v12/Heartbeat.json").member = "";
    },
    /Unknown key member in \S*v12\/Heartbeat\.json/,
  ],
  [
    "a derived entry without a generator",
    (entryOf) => {
      delete entryOf("v12/Heartbeat.json").generator;
    },
    /Missing key generator in \S*v12\/Heartbeat\.json/,
  ],
  [
    "a derived entry of another generator",
    (entryOf) => {
      entryOf("v12/Heartbeat.json").generator = "scripts/generate-model.mjs";
    },
    /Unexpected generator of \S*v12\/Heartbeat\.json/,
  ],
  [
    "a derived version outside its directory",
    (entryOf) => {
      entryOf("v12/Heartbeat.json").version = "1.5";
    },
    /Unexpected version of \S*v12\/Heartbeat\.json/,
  ],
  [
    "the archive of another derived version",
    (entryOf) => {
      entryOf("v12/Heartbeat.json").archive = entryOf("v15/Heartbeat.json").archive;
    },
    /Unexpected archive of \S*v12\/Heartbeat\.json/,
  ],
  [
    "an archive digest of a derived entry that differs from sources.json",
    (entryOf) => {
      entryOf("v15/Heartbeat.json").archive.sha256 = "0".repeat(64);
    },
    /Unexpected archive of \S*v15\/Heartbeat\.json/,
  ],
  [
    "a WSDL digest of a derived entry that differs from sources.json",
    (entryOf) => {
      entryOf("v15/Heartbeat.json").members[0].sha256 = "0".repeat(64);
    },
    /Unexpected members of \S*v15\/Heartbeat\.json/,
  ],
  [
    "a WSDL path of a derived entry that differs from sources.json",
    (entryOf) => {
      entryOf("v15/Heartbeat.json").members[0].path = "Other.wsdl";
    },
    /Unexpected members of \S*v15\/Heartbeat\.json/,
  ],
  [
    "a derived entry citing the WSDL of the other service",
    (entryOf) => {
      entryOf("v15/Heartbeat.json").members = entryOf("v15/Reset.json").members;
    },
    /Unexpected members of \S*v15\/Heartbeat\.json/,
  ],
  [
    "a derived entry citing its WSDL twice",
    (entryOf) => {
      const { members } = entryOf("v15/Heartbeat.json");
      members.push(members[0]);
    },
    /Unexpected members of \S*v15\/Heartbeat\.json/,
  ],
  [
    "a derived entry without a WSDL",
    (entryOf) => {
      entryOf("v15/Heartbeat.json").members = [];
    },
    /Unexpected members of \S*v15\/Heartbeat\.json/,
  ],
  [
    "a shared action citing one of its two WSDLs",
    (entryOf) => {
      entryOf("v15/DataTransfer.json").members.pop();
    },
    /Unexpected members of \S*v15\/DataTransfer\.json/,
  ],
  [
    "an unknown exception on the file that has one",
    (entryOf) => {
      entryOf("v12/RemoteStartTransaction.json").exception = "other";
    },
    /Unexpected exception of \S*v12\/RemoteStartTransaction\.json: "other"/,
  ],
  [
    "the known exception missing from its file",
    (entryOf) => {
      delete entryOf("v12/RemoteStartTransaction.json").exception;
    },
    /Unexpected exception of \S*v12\/RemoteStartTransaction\.json: undefined/,
  ],
  [
    "the known exception on another file",
    (entryOf) => {
      const { exception } = entryOf("v12/RemoteStartTransaction.json");
      entryOf("v15/RemoteStartTransaction.json").exception = exception;
    },
    /Unexpected exception of \S*v15\/RemoteStartTransaction\.json/,
  ],
  [
    "a derived file listed twice",
    (entryOf, { files }) => {
      files.push(entryOf("v15/UpdateFirmwareResponse.json"));
    },
    /Derived manifest must list each file once, sorted by path/,
  ],
  [
    "a derived manifest not sorted by path",
    (_entryOf, { files }) => {
      files.reverse();
    },
    /Derived manifest must list each file once, sorted by path/,
  ],
];

for (const [name, edit, message] of refusedDerivedManifests) {
  test(`rejects ${name}`, async () => {
    await withCopyOfDerived(async (_derived, directory) => {
      await editJson(directory, `${derivedSchemas}/manifest.json`, (manifest) => {
        const entryOf = (path) =>
          manifest.files.find((entry) => entry.path === `${derivedSchemas}/${path}`);
        edit(entryOf, manifest);
      });
      await assert.rejects(checkDerivedSchemas(directory), message);
    });
  });
}

/** Removes files of the derived directory along with their manifest entries. */
async function removeDerived(directory, paths) {
  const removed = paths.map((path) => `${derivedSchemas}/${path}`);
  for (const path of removed) await rm(join(directory, path));
  await editJson(directory, `${derivedSchemas}/manifest.json`, (manifest) => {
    manifest.files = manifest.files.filter(({ path }) => !removed.includes(path));
  });
}

test("rejects an inventoried action without its derived response", async () => {
  await withCopyOfDerived(async (_derived, directory) => {
    await removeDerived(directory, ["v12/ClearCacheResponse.json"]);
    await assert.rejects(
      checkDerivedSchemas(directory),
      /Derived schemas differ from the inventory: unexpected , missing \S*v12\/ClearCacheResponse\.json/,
    );
  });
});

test("rejects a derived schema of an action the version does not have", async () => {
  await withCopyOfDerived(async (derived, directory) => {
    await cp(join(derived, "v15/DataTransfer.json"), join(derived, "v12/DataTransfer.json"));
    await editJson(directory, `${derivedSchemas}/manifest.json`, ({ files }) => {
      const entry = files.find(({ path }) => path === `${derivedSchemas}/v15/DataTransfer.json`);
      files.push({ ...entry, path: `${derivedSchemas}/v12/DataTransfer.json` });
    });
    await assert.rejects(
      checkDerivedSchemas(directory),
      /Derived schemas differ from the inventory: unexpected \S*v12\/DataTransfer\.json/,
    );
  });
});

test("rejects another number of derived schemas, even when the inventory agrees", async () => {
  await withCopyOfDerived(async (_derived, directory) => {
    await removeDerived(directory, ["v15/ClearCache.json", "v15/ClearCacheResponse.json"]);
    await editJson(directory, "normative/inventory.json", (inventory) => {
      const { station } = bindingOf(inventory, "1.5", "soap").receivingServices;
      station.splice(station.indexOf("ClearCache"), 1);
    });
    await assert.rejects(
      checkDerivedSchemas(directory),
      /Expected 48 derived schemas for OCPP 1\.5, got 46/,
    );
  });
});

const divergences = "normative/legacy-divergences.json";
const connectorIdRule = "1.2-remote-start-transaction-connector-id";

/** The committed divergence file with everything its validation compares it to. */
async function readDivergences() {
  const { files } = await readJson(root, `${derivedSchemas}/manifest.json`);
  return {
    file: await readJson(root, divergences),
    references: {
      sources: await readSources(),
      inventory: await readJson(root, "normative/inventory.json"),
      derived: new Map(
        await Promise.all(files.map(async ({ path }) => [path, await readJson(root, path)])),
      ),
    },
  };
}

test("accepts the committed divergence rules", async () => {
  const { rules } = await checkDivergences(root);
  assert.equal(rules.filter(({ version }) => version === "1.2").length, 25);
  assert.equal(rules.filter(({ version }) => version === "1.5").length, 21);
  assert.deepEqual(
    rules.filter(({ schema }) => Object.hasOwn(schema, "additionalProperties")),
    [rules.find(({ id }) => id === connectorIdRule)],
  );
});

test("checks the divergence file of the directory against its schemas and inventory", async () => {
  await withCopyOfDerived(async (_derived, directory) => {
    await checkDivergences(directory);
    await editJson(directory, divergences, ({ rules }) => {
      rules[0].schema.properties = { other: {} };
    });
    await assert.rejects(
      checkDivergences(directory),
      /1\.2-authorize-request-id-tag: #\/properties\/other does not exist in \S*v12\/Authorize\.json/,
    );
  });
});

// A derived schema with a field of each type, $ref being a field name here.
const derivedFields = {
  type: "object",
  properties: {
    $ref: { type: "string", enum: ["a", "b"] },
    text: { type: "string", maxLength: 20 },
    count: { type: "integer", minimum: 1, maximum: 9 },
    ratio: { type: "number" },
    list: { type: "array", minItems: 1, maxItems: 9, items: { type: "string" } },
    rows: {
      type: "array",
      items: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
  },
  required: ["text"],
};

/** Validates `schema` as the one of a rule on derivedFields. */
async function validateDivergenceSchema(schema) {
  const { file, references } = await readDivergences();
  references.derived.set(`${derivedSchemas}/v12/Authorize.json`, derivedFields);
  const rule = file.rules.find(({ id }) => id === "1.2-authorize-request-id-tag");
  // The other rule of the action, on the response, keeps its own schema.
  rule.schema = schema;
  validateDivergences(file, references);
}

for (const schema of [
  { properties: { $ref: { maxLength: 15 } } },
  { properties: { $ref: { enum: ["a"] } } },
  { properties: { text: { enum: ["a"] } } },
  { properties: { text: { maxLength: 19 } } },
  { properties: { text: { maxLength: 0 } } },
  { properties: { count: { minimum: 2 } } },
  { properties: { count: { maximum: 8 } } },
  { properties: { ratio: { minimum: -0.5 } } },
  { properties: { ratio: { type: "integer" } } },
  { properties: { list: { minItems: 2 } } },
  { properties: { list: { maxItems: 8 } } },
  { properties: { list: { items: { maxLength: 15 } } } },
  { properties: { rows: { items: { properties: { id: { maxLength: 15 } } } } } },
  { required: ["$ref"] },
]) {
  test(`accepts the divergence schema ${JSON.stringify(schema)}`, async () => {
    await validateDivergenceSchema(schema);
  });
}

const refusedDivergenceSchemas = [
  // Not one constraint of one field.
  [
    { properties: { text: { maxLength: 15 }, $ref: { maxLength: 15 } } },
    /must constrain one field at #\/properties, not text,\$ref$/,
  ],
  [{ properties: {} }, /must constrain one field at #\/properties, not none$/],
  [
    { properties: { rows: { items: { properties: {} } } } },
    /must constrain one field at #\/properties\/rows\/items\/properties, not none$/,
  ],
  [
    { properties: { text: { maxLength: 15, enum: ["a"] } } },
    /must have one keyword at #\/properties\/text, not maxLength,enum$/,
  ],
  [
    { properties: { text: { maxLength: 15 } }, required: ["$ref"] },
    /must have one keyword at #, not properties,required$/,
  ],
  [
    { properties: { list: { maxItems: 8, items: { maxLength: 15 } } } },
    /must have one keyword at #\/properties\/list, not maxItems,items$/,
  ],
  [{ properties: { text: {} } }, /must not be empty at #\/properties\/text$/],
  [{ required: ["$ref", "list"] }, /Invalid required .* at #$/],
  [{ required: [] }, /Invalid required .* at #$/],
  // A keyword of another type of field.
  ...[
    ["count", "maxLength", 15, "integer"],
    ["list", "maxLength", 15, "array"],
    ["text", "minimum", 1, "string"],
    ["text", "maximum", 1, "string"],
    ["text", "minItems", 1, "string"],
    ["text", "maxItems", 1, "string"],
    ["list", "properties", { id: { maxLength: 15 } }, "array"],
    ["text", "items", { maxLength: 15 }, "string"],
    ["text", "required", ["id"], "string"],
  ].map(([field, keyword, value, type]) => [
    { properties: { [field]: { [keyword]: value } } },
    new RegExp(`Keyword ${keyword} of .* does not fit the type ${type} of #/properties/${field} `),
  ]),
  // A value its keyword cannot have.
  ...[
    ["text", "maxLength", "15"],
    ["text", "maxLength", -1],
    ["text", "maxLength", 1.5],
    ["list", "minItems", null],
    ["list", "maxItems", "8"],
    ["count", "minimum", "2"],
    ["count", "maximum", null],
    ["text", "enum", "a"],
    ["text", "enum", []],
    ["ratio", "type", ["integer"]],
  ].map(([field, keyword, value]) => [
    { properties: { [field]: { [keyword]: value } } },
    new RegExp(`Invalid ${keyword} .* at #/properties/${field}$`),
  ]),
  // A constraint the derived schema already states.
  ...[
    ["text", "maxLength", 20],
    ["text", "maxLength", 21],
    ["count", "minimum", 1],
    ["count", "minimum", 0],
    ["count", "maximum", 9],
    ["count", "maximum", 10],
    ["list", "minItems", 1],
    ["rows", "minItems", 0],
    ["list", "maxItems", 9],
    ["list", "maxItems", 10],
    ["$ref", "enum", ["b", "a"]],
    ["$ref", "enum", ["a", "b", "c"]],
    ["text", "type", "string"],
    ["count", "type", "number"],
    ["rows", "items", { required: ["id"] }],
  ].map(([field, keyword, value]) => [
    { properties: { [field]: { [keyword]: value } } },
    /The derived schema already implies \w+ of divergence rule 1\.2-authorize-request-id-tag at #/,
  ]),
  [{ required: ["text"] }, /already implies required of .* at #$/],
  // A required field the derived schema does not have.
  [{ required: ["other"] }, /#\/properties\/other does not exist in \S*v12\/Authorize\.json/],
  [{ required: ["toString"] }, /#\/properties\/toString does not exist in /],
];

for (const [schema, message] of refusedDivergenceSchemas) {
  test(`rejects the divergence schema ${JSON.stringify(schema)}`, async () => {
    await assert.rejects(validateDivergenceSchema(schema), message);
  });
}

// Each edit gets the rule finder, the file and what it is compared to.
const refusedDivergences = [
  [
    "another format version of the divergence file",
    (_ruleOf, file) => {
      file.formatVersion = 2;
    },
    /Unsupported formatVersion 2 of the divergence rules/,
  ],
  [
    "an unknown key of the divergence file",
    (_ruleOf, file) => {
      file.notes = [];
    },
    /Unknown key notes in divergence rules/,
  ],
  [
    "a divergence file without rules",
    (_ruleOf, file) => {
      delete file.rules;
    },
    /Missing key rules in divergence rules/,
  ],
  [
    "divergence rules that are not a list",
    (_ruleOf, file) => {
      file.rules = {};
    },
    /Divergence rules must be an array/,
  ],
  [
    "a divergence rule that is not an object",
    (_ruleOf, file) => {
      file.rules[0] = null;
    },
    /divergence rules\[0\] must be an object/,
  ],
  [
    "an unknown key of a divergence rule",
    (ruleOf) => {
      ruleOf("1.5-send-local-list-request-hash").comment = "none";
    },
    /Unknown key comment in divergence rules\[\d+\]/,
  ],
  [
    "a divergence rule without a source",
    (ruleOf) => {
      delete ruleOf("1.5-send-local-list-request-hash").source;
    },
    /Missing key source in divergence rules\[\d+\]/,
  ],
  [
    "an unknown key of a divergence source",
    (ruleOf) => {
      ruleOf("1.5-send-local-list-request-hash").source.page = "12";
    },
    /Unknown key page in divergence rules\[\d+\]\.source/,
  ],
  [
    "a divergence id that is not a string",
    (ruleOf) => {
      ruleOf("1.5-send-local-list-request-hash").id = 15;
    },
    /divergence rules\[\d+\]\.id must be a non-empty string/,
  ],
  [
    "two divergence rules of one id",
    (_ruleOf, { rules }) => {
      rules.splice(1, 0, rules[0]);
    },
    /Duplicate divergence rule 1\.2-authorize-request-id-tag/,
  ],
  [
    "a divergence id of another version",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").id = "1.5-authorize-request-id-tag";
    },
    /Divergence rule 1\.5-authorize-request-id-tag must be 1\.2- followed by a kebab-case name/,
  ],
  [
    "a divergence id that matches the version by any character",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").id = "1x2-authorize-request-id-tag";
    },
    /Divergence rule 1x2-authorize-request-id-tag must be 1\.2- followed/,
  ],
  [
    "a divergence id that is not kebab-case",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").id = "1.2-authorize-request-idTag";
    },
    /Divergence rule 1\.2-authorize-request-idTag must be 1\.2- followed/,
  ],
  [
    "a divergence rule of a version that has official schemas",
    (ruleOf) => {
      ruleOf("1.5-send-local-list-request-hash").version = "1.6";
    },
    /Unexpected version 1\.6 of divergence rule 1\.5-send-local-list-request-hash/,
  ],
  [
    "a divergence rule of an action the version does not have",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").action = "DataTransfer";
    },
    /DataTransfer of divergence rule 1\.2-authorize-request-id-tag is not a CALL action of OCPP 1\.2/,
  ],
  [
    "a divergence rule of an action the JSON binding does not list",
    (ruleOf, _file, { inventory }) => {
      const { types } = bindingOf(inventory, "1.2", "json");
      types.CALL = types.CALL.filter((action) => action !== "Authorize");
    },
    /Authorize of divergence rule 1\.2-authorize-request-id-tag is not a CALL action of OCPP 1\.2/,
  ],
  [
    "a divergence rule of another kind",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").kind = "send";
    },
    /Unexpected kind send of divergence rule 1\.2-authorize-request-id-tag/,
  ],
  [
    "a divergence source other than the pinned specification",
    (ruleOf) => {
      const { source } = ruleOf("1.5-send-local-list-request-hash");
      source.document = "OCPP 1.5/OCPP 1.5 Technical Description.pdf";
    },
    /Divergence rule 1\.5-send-local-list-request-hash must cite OCPP 1\.5\/OCPP 1\.5 Specification\.pdf/,
  ],
  [
    "a divergence source of the other version",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").source.document = ruleOf(
        "1.5-send-local-list-request-hash",
      ).source.document;
    },
    /Divergence rule 1\.2-authorize-request-id-tag must cite OCPP 1\.2\//,
  ],
  ...["6.", ".2", "6..2", "section 6.2", "6.2 "].map((section) => [
    `the divergence section ${JSON.stringify(section)}`,
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").source.section = section;
    },
    /Section of divergence rule 1\.2-authorize-request-id-tag must be a dotted number/,
  ]),
  ...["", 6.2].map((section) => [
    `the divergence section ${JSON.stringify(section)}`,
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").source.section = section;
    },
    /divergence rules\[\d+\]\.source\.section must be a non-empty string/,
  ]),
  ...[null, [], "string", false].map((schema) => [
    `the divergence schema ${JSON.stringify(schema)}`,
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").schema = schema;
    },
    /Schema of divergence rule 1\.2-authorize-request-id-tag must be an object at #$/,
  ]),
  [
    "an empty divergence schema",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").schema = {};
    },
    /Schema of divergence rule 1\.2-authorize-request-id-tag must not be empty/,
  ],
  ...[
    "$schema",
    "$ref",
    "description",
    "title",
    "definitions",
    "minLength",
    "pattern",
    "format",
    "constructor",
  ].flatMap((keyword) => [
    [
      `the divergence keyword ${keyword}`,
      (ruleOf) => {
        ruleOf("1.2-authorize-request-id-tag").schema[keyword] = "x";
      },
      new RegExp(
        `Unsupported keyword ${keyword.replace("$", "\\$")} in divergence rule 1\\.2-authorize-request-id-tag at #$`,
      ),
    ],
    [
      `the nested divergence keyword ${keyword}`,
      (ruleOf) => {
        const { schema } = ruleOf("1.5-get-configuration-response-configuration-key-key");
        schema.properties.configurationKey.items.properties.key[keyword] = "x";
      },
      new RegExp(
        `Unsupported keyword ${keyword.replace("$", "\\$")} .* at #/properties/configurationKey/items/properties/key$`,
      ),
    ],
  ]),
  [
    "divergence properties that are not an object",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").schema.properties = [];
    },
    /Schema of divergence rule 1\.2-authorize-request-id-tag must be an object at #\/properties$/,
  ],
  [
    "a divergence property schema that is not an object",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").schema.properties.idTag = true;
    },
    /must be an object at #\/properties\/idTag$/,
  ],
  [
    "divergence items that are not an object",
    (ruleOf) => {
      ruleOf("1.5-get-configuration-request-key").schema.properties.key.items = [];
    },
    /must be an object at #\/properties\/key\/items$/,
  ],
  [
    "a divergence property the derived schema does not have",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").schema.properties = { tag: { maxLength: 15 } };
    },
    /1\.2-authorize-request-id-tag: #\/properties\/tag does not exist in \S*v12\/Authorize\.json/,
  ],
  [
    "a divergence property named after an Object member",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").schema.properties = { toString: { maxLength: 15 } };
    },
    /#\/properties\/toString does not exist in \S*v12\/Authorize\.json/,
  ],
  [
    "a divergence property of the request in a response rule",
    (ruleOf) => {
      ruleOf("1.2-authorize-response-id-tag-info-parent-id-tag").schema.properties = {
        idTag: { maxLength: 15 },
      };
    },
    /#\/properties\/idTag does not exist in \S*v12\/AuthorizeResponse\.json/,
  ],
  [
    "a nested divergence property the derived schema does not have",
    (ruleOf) => {
      const { schema } = ruleOf("1.2-authorize-response-id-tag-info-parent-id-tag");
      schema.properties.idTagInfo.properties = { parent: { maxLength: 15 } };
    },
    /#\/properties\/idTagInfo\/properties\/parent does not exist in \S*v12\/AuthorizeResponse\.json/,
  ],
  [
    "divergence items of a field that is not an array",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").schema.properties.idTag = { items: { maxLength: 15 } };
    },
    /Keyword items of .* does not fit the type string of #\/properties\/idTag in \S*v12\/Authorize\.json/,
  ],
  ...[
    { properties: { tag: {} }, additionalProperties: false },
    { properties: { idTag: {}, connectorId: {} }, additionalProperties: false },
    { properties: { idTag: { maxLength: 15 } }, additionalProperties: false },
    { properties: { idTag: {} }, additionalProperties: false, required: ["idTag"] },
    { properties: { idTag: {} }, additionalProperties: true },
    { properties: { idTag: {} } },
    { properties: { connectorId: { maximum: 9 } } },
    {},
  ].map((schema) => [
    `the schema ${JSON.stringify(schema)} of the connectorId rule`,
    (ruleOf) => {
      ruleOf(connectorIdRule).schema = schema;
    },
    /Schema of divergence rule 1\.2-remote-start-transaction-connector-id must be \{"properties":\{"idTag":\{\}\},"additionalProperties":false\}\n/,
  ]),
  [
    "divergence rules of which the derived schema is missing",
    (_ruleOf, _file, { derived }) => {
      derived.delete(`${derivedSchemas}/v12/Authorize.json`);
    },
    /No derived schema \S*v12\/Authorize\.json for divergence rule 1\.2-authorize-request-id-tag/,
  ],
  [
    "divergence rules not sorted by version",
    (_ruleOf, { rules }) => {
      rules.push(rules.shift());
    },
    /Divergence rules must be sorted by version, action, kind and id/,
  ],
  [
    "divergence rules not sorted by action",
    (_ruleOf, { rules }) => {
      const index = rules.findIndex(({ action }) => action === "BootNotification");
      rules.splice(0, 0, ...rules.splice(index, 1));
    },
    /Divergence rules must be sorted/,
  ],
  [
    "a divergence response rule ahead of the request rule of its action",
    (_ruleOf, { rules }) => {
      rules.splice(0, 2, rules[1], rules[0]);
    },
    /Divergence rules must be sorted/,
  ],
  [
    "divergence rules not sorted by id",
    (_ruleOf, { rules }) => {
      const index = rules.findIndex(({ action }) => action === "BootNotification");
      rules.splice(index, 2, rules[index + 1], rules[index]);
    },
    /Divergence rules must be sorted/,
  ],
  [
    "a derived exception without its divergence rule",
    (ruleOf, file) => {
      file.rules = file.rules.filter(({ id }) => id !== connectorIdRule);
    },
    /Missing divergence rule 1\.2-remote-start-transaction-connector-id for \S*v12\/RemoteStartTransaction\.json/,
  ],
  [
    "the rule of a derived exception under another name",
    (ruleOf) => {
      ruleOf(connectorIdRule).id = `${connectorIdRule}-renamed`;
    },
    /Missing divergence rule 1\.2-remote-start-transaction-connector-id/,
  ],
  [
    "the rule of a derived exception on another action",
    (ruleOf, { rules }) => {
      const rule = ruleOf(connectorIdRule);
      const target = ruleOf("1.2-start-transaction-request-id-tag");
      rules.splice(rules.indexOf(rule), 1);
      rules.splice(rules.indexOf(target), 0, { ...rule, action: target.action });
    },
    /Missing divergence rule 1\.2-remote-start-transaction-connector-id/,
  ],
  [
    "the rule of a derived exception on the response of its action",
    (ruleOf, { rules }) => {
      const rule = ruleOf(connectorIdRule);
      const last = ruleOf("1.2-remote-start-transaction-request-id-tag");
      const schema = { properties: { status: {} }, additionalProperties: false };
      rules.splice(rules.indexOf(rule), 1);
      rules.splice(rules.indexOf(last) + 1, 0, { ...rule, kind: "response", schema });
    },
    /Missing divergence rule 1\.2-remote-start-transaction-connector-id/,
  ],
  [
    "additionalProperties in a rule that is not a derived exception",
    (ruleOf) => {
      ruleOf("1.2-authorize-request-id-tag").schema.additionalProperties = false;
    },
    /Divergence rule 1\.2-authorize-request-id-tag uses additionalProperties without a derived exception/,
  ],
  [
    "a nested additionalProperties in a rule that is not a derived exception",
    (ruleOf) => {
      const { schema } = ruleOf("1.5-get-configuration-response-configuration-key-key");
      schema.properties.configurationKey.items.additionalProperties = false;
    },
    /1\.5-get-configuration-response-configuration-key-key uses additionalProperties without/,
  ],
];

for (const [name, edit, message] of refusedDivergences) {
  test(`rejects ${name}`, async () => {
    const { file, references } = await readDivergences();
    validateDivergences(file, references);
    const ruleOf = (id) => file.rules.find((rule) => rule.id === id);
    edit(ruleOf, file, references);
    assert.throws(() => validateDivergences(file, references), message);
  });
}

const featureProfiles = "normative/feature-profiles.json";

/** The committed feature profiles with everything their validation compares them to. */
async function readFeatureProfiles() {
  return {
    file: await readJson(root, featureProfiles),
    references: {
      sources: await readSources(),
      inventory: await readJson(root, "normative/inventory.json"),
    },
  };
}

// Section 9.1.29 gives the identifiers and their order, section 3.3 the number of
// messages. Erratum 3.2 puts the columns of its last three profiles in order.
test("accepts the committed feature profiles", async () => {
  const { profiles } = await checkFeatureProfiles(root);
  assert.deepEqual(
    profiles.map(({ id, actions }) => [id, actions.length]),
    [
      ["Core", 16],
      ["FirmwareManagement", 4],
      ["LocalAuthListManagement", 2],
      ["Reservation", 2],
      ["SmartCharging", 3],
      ["RemoteTrigger", 1],
    ],
  );
  const actionsOf = (id) => profiles.find((profile) => profile.id === id).actions;
  assert.deepEqual(actionsOf("Reservation"), ["CancelReservation", "ReserveNow"]);
  assert.deepEqual(actionsOf("RemoteTrigger"), ["TriggerMessage"]);
});

test("checks the feature profiles of the directory against its inventory", async () => {
  await withCopyOf([provenance, "normative"], async (directory) => {
    await checkFeatureProfiles(directory);
    await editJson(directory, "normative/inventory.json", (inventory) => {
      const { specification } = bindingOf(inventory, "1.6", "json").origins;
      specification.splice(specification.indexOf("Reset"), 1);
    });
    await assert.rejects(
      checkFeatureProfiles(directory),
      /Reset of feature profile Core is not a specification action of OCPP 1\.6/,
    );
  });
});

// Each edit gets the profile finder, the file and what it is compared to.
const refusedFeatureProfiles = [
  [
    "another format version of the feature profiles",
    (_profileOf, file) => {
      file.formatVersion = 2;
    },
    /Unsupported formatVersion 2 of the feature profiles/,
  ],
  [
    "feature profiles of another version",
    (_profileOf, file) => {
      file.version = "1.5";
    },
    /Unexpected version 1\.5 of the feature profiles/,
  ],
  [
    "an unknown key of the feature profiles",
    (_profileOf, file) => {
      file.notes = [];
    },
    /Unknown key notes in feature profiles/,
  ],
  [
    "feature profiles without sources",
    (_profileOf, file) => {
      delete file.sources;
    },
    /Missing key sources in feature profiles/,
  ],
  [
    "feature profiles of another edition",
    (_profileOf, _file, { sources }) => {
      release16(sources).edition = 3;
    },
    /Feature profiles must cite the pinned OCPP 1\.6 specification and errata sheet/,
  ],
  [
    "feature profiles of another errata revision",
    (_profileOf, _file, { sources }) => {
      release16(sources).errata[0].revision = "2026-04";
    },
    /Feature profiles must cite the pinned OCPP 1\.6 specification and errata sheet/,
  ],
  [
    "feature profiles without the erratum on their table",
    (_profileOf, { sources }) => {
      sources.errata.sections = ["3.3"];
    },
    /Feature profiles must cite the pinned OCPP 1\.6 specification and errata sheet/,
  ],
  [
    "feature profiles that are not a list",
    (_profileOf, file) => {
      file.profiles = {};
    },
    /Feature profiles must be an array/,
  ],
  [
    "a feature profile that is not an object",
    (_profileOf, { profiles }) => {
      profiles[0] = null;
    },
    /feature profiles\[0\] must be an object/,
  ],
  [
    "an unknown key of a feature profile",
    (profileOf) => {
      profileOf("Core").description = "none";
    },
    /Unknown key description in feature profiles\[0\]/,
  ],
  [
    "a feature profile without actions",
    (profileOf) => {
      delete profileOf("Core").actions;
    },
    /Missing key actions in feature profiles\[0\]/,
  ],
  [
    "a feature profile of another id",
    (profileOf) => {
      profileOf("SmartCharging").id = "Smart Charging";
    },
    /Feature profiles must be, in this order, Core \(Core\), FirmwareManagement/,
  ],
  [
    "a feature profile of another name",
    (profileOf) => {
      profileOf("SmartCharging").name = "SmartCharging";
    },
    /Feature profiles must be, in this order, Core \(Core\), FirmwareManagement/,
  ],
  [
    "a missing feature profile",
    (_profileOf, { profiles }) => {
      profiles.pop();
    },
    /Feature profiles must be, in this order, Core \(Core\), FirmwareManagement/,
  ],
  [
    "a feature profile listed twice",
    (_profileOf, { profiles }) => {
      profiles.push(profiles[0]);
    },
    /Feature profiles must be, in this order, Core \(Core\), FirmwareManagement/,
  ],
  [
    "feature profiles in another order",
    (_profileOf, { profiles }) => {
      profiles.reverse();
    },
    /Feature profiles must be, in this order, Core \(Core\), FirmwareManagement/,
  ],
  [
    "actions of a feature profile that are not a list",
    (profileOf) => {
      profileOf("RemoteTrigger").actions = "TriggerMessage";
    },
    /Actions of feature profile RemoteTrigger must be an array/,
  ],
  [
    "actions of a feature profile in another order",
    (profileOf) => {
      profileOf("Reservation").actions.reverse();
    },
    /Actions of feature profile Reservation must be sorted/,
  ],
  [
    "an action without feature profile",
    (profileOf) => {
      profileOf("Core").actions.pop();
    },
    /Action UnlockConnector of OCPP 1\.6 has no feature profile/,
  ],
  [
    "a feature profile of no action",
    (profileOf) => {
      profileOf("RemoteTrigger").actions = [];
    },
    /Action TriggerMessage of OCPP 1\.6 has no feature profile/,
  ],
  [
    "an action in two feature profiles",
    (profileOf) => {
      profileOf("RemoteTrigger").actions.unshift("Reset");
    },
    /Reset is listed by feature profiles Core and RemoteTrigger/,
  ],
  [
    "an action twice in a feature profile",
    (profileOf) => {
      profileOf("RemoteTrigger").actions.push("TriggerMessage");
    },
    /TriggerMessage is listed by feature profiles RemoteTrigger and RemoteTrigger/,
  ],
  [
    "an unknown action in a feature profile",
    (profileOf) => {
      profileOf("RemoteTrigger").actions.push("UnknownAction");
    },
    /UnknownAction of feature profile RemoteTrigger is not a specification action of OCPP 1\.6/,
  ],
  [
    "a whitepaper action in a feature profile",
    (profileOf) => {
      profileOf("RemoteTrigger").actions.unshift("ExtendedTriggerMessage");
    },
    /ExtendedTriggerMessage of feature profile RemoteTrigger is not a specification action of OCPP 1\.6/,
  ],
];

for (const [name, edit, message] of refusedFeatureProfiles) {
  test(`rejects ${name}`, async () => {
    const { file, references } = await readFeatureProfiles();
    validateFeatureProfiles(file, references);
    const profileOf = (id) => file.profiles.find((profile) => profile.id === id);
    edit(profileOf, file, references);
    assert.throws(() => validateFeatureProfiles(file, references), message);
  });
}
