// What the modules of the SDK give each other and no consumer: no entry point of the
// package exports it. Of the types, `declaration-names.types.ts` checks the same.
import { readFileSync } from "node:fs";

import { expect, it } from "vite-plus/test";

import { createEvents } from "../src/rpc/events.js";
import { encodeElements } from "../src/wire/encode.js";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  readonly exports: Readonly<Record<string, string | { readonly import: string }>>;
};
// A file that ships as it is, such as a schema, is a path alone.
const entries = Object.entries(manifest.exports).flatMap(([name, entry]) =>
  typeof entry === "string"
    ? []
    : [[name, entry.import.replace("./dist/", "../src/").replace(/\.js$/, ".ts")] as const],
);

it.each(entries)("%s exports nothing internal of the codec or of the events", async (_, path) => {
  const entry = (await import(new URL(path, import.meta.url).href)) as object;
  // Under any name.
  const values = Object.values(entry) as unknown[];
  expect(values).not.toContain(encodeElements);
  expect(values).not.toContain(createEvents);
});
