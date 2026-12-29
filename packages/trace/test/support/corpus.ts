// The pinned conformance corpus of the Open OCPP Trace specification.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = new URL("../fixtures/open-ocpp-trace/", import.meta.url);

/** The files that the manifest names, with their digests. */
export const manifest = readFileSync(new URL("manifest.sha256", root), "utf8")
  .trimEnd()
  .split("\n")
  .map((line) => ({ sha256: line.slice(0, 64), path: line.slice(66) }));

export const readCorpus = (path: string): string => readFileSync(new URL(path, root), "utf8");

export const digestOf = (path: string): string =>
  createHash("sha256")
    .update(readFileSync(new URL(path, root)))
    .digest("hex");
