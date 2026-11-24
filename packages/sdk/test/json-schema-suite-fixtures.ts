// Reader of the vendored JSON-Schema-Test-Suite subset, shared by the suite
// test and the differential test.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const suiteRoot = fileURLToPath(new URL("./fixtures/json-schema-test-suite/", import.meta.url));

interface Manifest {
  readonly repository: string;
  readonly tag: string;
  readonly commit: string;
  readonly license: string;
  readonly files: Readonly<Record<string, string>>;
}

interface SuiteCase {
  readonly description: string;
  readonly data: unknown;
  readonly valid: boolean;
}

interface SuiteGroup {
  readonly description: string;
  readonly schema: unknown;
  readonly tests: readonly SuiteCase[];
}

interface SuiteFile {
  readonly file: string;
  readonly draft: (typeof DRAFTS)[keyof typeof DRAFTS];
  readonly groups: readonly SuiteGroup[];
}

const DRAFTS = {
  "tests/draft4/": "draft-04",
  "tests/draft6/": "draft-06",
} as const;

export const read = (path: string): Buffer => readFileSync(join(suiteRoot, path));
export const manifest = JSON.parse(read("manifest.json").toString("utf8")) as Manifest;

/** Every vendored file but the manifest, as a sorted POSIX path. */
export const vendored = readdirSync(suiteRoot, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(suiteRoot, join(entry.parentPath, entry.name)).split(sep).join("/"))
  .filter((path) => path !== "manifest.json")
  .sort();

export const suiteFiles: readonly SuiteFile[] = vendored
  .filter((path) => path.endsWith(".json"))
  .map((file) => {
    const draft = Object.entries(DRAFTS).find(([prefix]) => file.startsWith(prefix))?.[1];
    if (draft === undefined) {
      throw new Error(`No draft for vendored file ${file}`);
    }
    return {
      file,
      draft,
      groups: JSON.parse(read(file).toString("utf8")) as readonly SuiteGroup[],
    };
  });
