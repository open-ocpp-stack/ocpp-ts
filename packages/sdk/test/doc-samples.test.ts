// The TypeScript samples of the documents below: each one is a fixture that
// `check` compiles, and prints what the comments above its logs say.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const readText = (path: string): string =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

const { exports } = JSON.parse(readText("packages/sdk/package.json")) as {
  readonly exports: Readonly<Record<string, { readonly import: string }>>;
};
/** Package entry points to the sources that the fixtures import. */
const toSources = (code: string): string =>
  code.replace(/"@open-ocpp-stack\/ocpp-ts(\/[^"]*)?"/g, (specifier, path = "") => {
    const entry = exports[`.${path}`];
    if (entry === undefined) throw new Error(`no entry point ${specifier}`);
    return `"${entry.import.replace("./dist/", "../../src/")}"`;
  });

/** Documents with TypeScript samples, and the fixtures that are their copies, in order. */
const samples: readonly {
  readonly doc: string;
  readonly fixtures: readonly string[];
  readonly run: () => Promise<unknown>;
}[] = [
  {
    doc: "docs/legacy-ocpp-json.md",
    fixtures: ["legacy-ocpp-json.ts"],
    run: () => import("./samples/legacy-ocpp-json.js"),
  },
  {
    doc: "docs/rpc.md",
    fixtures: ["rpc.ts"],
    run: () => import("./samples/rpc.js"),
  },
  {
    doc: "docs/validation.md",
    fixtures: ["specification-divergences.ts", "data-transfer-json.ts"],
    run: async () => {
      await import("./samples/specification-divergences.js");
      await import("./samples/data-transfer-json.js");
    },
  },
];

describe.each(samples)("sample of $doc", ({ doc, fixtures, run }) => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const blocks = [...readText(doc).matchAll(/```ts\n([^]*?)```/g)].map(([, code = ""]) => code);

  it("is the fixtures that check compiles", () => {
    expect(blocks.map(toSources)).toEqual(
      fixtures.map((fixture) => readText(`packages/sdk/test/samples/${fixture}`)),
    );
  });

  it("prints what its comments say", async () => {
    const log = vi.spyOn(console, "log").mockReturnValue();
    await run();
    const comments = blocks.flatMap((code) =>
      [...code.matchAll(/\/\/ (.*)\n\s*console\.log/g)].map(([, line]) => line),
    );
    expect(comments.length).toBeGreaterThan(0);
    expect(log.mock.calls.map((fields) => fields.join(" "))).toEqual(comments);
  });
});
