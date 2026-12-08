// Fails when interop evidence holds a credential or a host path:
// node scripts/interop/check-evidence-secrets.mjs DIR...
// Scans every *.json and *.jsonl file under the directories and prints
// "file: JSON-path: rule" for each finding.
// Exit codes: 0 nothing found, 1 findings, 2 usage, unreadable or invalid JSON.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Rules on the value of any string. OCPP identifiers (idTag, idToken) are no
// secrets, so no rule looks at those keys.
const valueRules = [
  // A token68 of 8 characters or more that is not a plain lowercase word: "Basic
  // authentication" is prose, "Basic dXNlcjpwYXNz" is a credential.
  ["http-credential", /\b(?:Basic|Bearer) +(?![a-z]+\b)[\w.~+/-]{8,}=*/],
  ["url-userinfo", /\b[a-z][\w+.-]*:\/\/[^\s/?#@]+@/i],
  ["github-token", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,})/],
  // Not inside a URL path or a relative path: the character before the slash
  // is none of a name.
  [
    "host-path",
    /(?:^|[^\w.~-])\/(?:Users|home|root|private|tmp|var\/folders|opt\/hostedtoolcache|github|runner)\/|(?:^|[^\w])[A-Za-z]:[\\/]/,
  ],
];

// Keys whose non-empty string value is a secret, compared in lowercase.
const secretKeys = new Set(
  [
    "password",
    "passwd",
    "secret",
    "authorization",
    "authorizationKey",
    "basicAuthPassword",
    "apiKey",
    "accessToken",
    "cookie",
    "set-cookie",
  ].map((key) => key.toLowerCase()),
);

const member = (path, key) =>
  /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;

/**
 * Lists the credentials and host paths of a parsed JSON value, in document order.
 * @returns {{ path: string, rule: string }[]}
 */
export function findSecrets(value, path = "$", key = undefined) {
  if (typeof value === "string") {
    const findings = valueRules
      .filter(([, pattern]) => pattern.test(value))
      .map(([rule]) => ({ path, rule }));
    if (value !== "" && key !== undefined && secretKeys.has(key.toLowerCase())) {
      findings.push({ path, rule: "secret-key" });
    }
    return findings;
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => findSecrets(item, `${path}[${index}]`));
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([name, item]) =>
      findSecrets(item, member(path, name), name),
    );
  }
  return [];
}

/** The *.json and *.jsonl files under a directory, sorted, at any depth. */
function evidenceFiles(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.jsonl?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/** Each JSON document of a file, with the label that names it in a finding. */
function documents(file) {
  const text = readFileSync(file, "utf8");
  if (!file.endsWith(".jsonl")) return [[file, text]];
  return text
    .split("\n")
    .map((line, index) => [`${file}:${index + 1}`, line])
    .filter(([, line]) => line.trim() !== "");
}

/**
 * Runs the command line.
 * @returns {0 | 1 | 2} the exit code
 */
export function main(args, { out, err }) {
  if (args.length === 0 || args.some((arg) => arg.startsWith("-"))) {
    err("Usage: node scripts/interop/check-evidence-secrets.mjs DIR...");
    return 2;
  }
  let found = false;
  let broken = false;
  for (const directory of args) {
    let files;
    try {
      files = evidenceFiles(directory);
    } catch (error) {
      err(`${directory}: cannot read: ${error.message}`);
      broken = true;
      continue;
    }
    if (files.length === 0) {
      err(`${directory}: no JSON file to scan`);
      broken = true;
    }
    for (const file of files) {
      let parts;
      try {
        parts = documents(file);
      } catch (error) {
        err(`${file}: cannot read: ${error.message}`);
        broken = true;
        continue;
      }
      for (const [label, text] of parts) {
        let value;
        try {
          value = JSON.parse(text);
        } catch (error) {
          err(`${label}: invalid JSON: ${error.message}`);
          broken = true;
          continue;
        }
        for (const { path, rule } of findSecrets(value)) {
          out(`${label}: ${path}: ${rule}`);
          found = true;
        }
      }
    }
  }
  if (broken) return 2;
  return found ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2), {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  });
}
