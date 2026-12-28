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

/** Documents, and the fixtures that are the copies of their TypeScript samples, in order. */
const samples: readonly {
  readonly doc: string;
  readonly fixtures: readonly string[];
  /** Runs the fixtures that log. */
  readonly run: () => Promise<unknown>;
}[] = [
  {
    doc: "docs/legacy-ocpp-json.md",
    fixtures: ["legacy-ocpp-json.ts"],
    run: () => import("./samples/legacy-ocpp-json.js"),
  },
  {
    doc: "docs/rpc.md",
    fixtures: [
      "rpc.ts",
      "session-wrapper.ts",
      "offer-divergences.ts",
      "accept-memory.ts",
      "refuse-result.ts",
      "after-reply.ts",
      "handler-map.ts",
      "refuse-before-boot.ts",
      "relaxed-validation.ts",
      "unchecked-replies.ts",
      "raw-frames.ts",
      "compatibility.ts",
      "unanswered-calls.ts",
      "observed-messages.ts",
      "event-stream.ts",
    ],
    run: async () => {
      await import("./samples/rpc.js");
      await import("./samples/offer-divergences.js");
      await import("./samples/relaxed-validation.js");
      await import("./samples/compatibility.js");
      await import("./samples/observed-messages.js");
      // These define functions, and call none.
      await import("./samples/session-wrapper.js");
      await import("./samples/accept-memory.js");
      await import("./samples/after-reply.js");
      await import("./samples/handler-map.js");
      await import("./samples/raw-frames.js");
      await import("./samples/unchecked-replies.js");
      await import("./samples/unanswered-calls.js");
      await import("./samples/event-stream.js");
    },
  },
  {
    doc: "docs/validation.md",
    fixtures: ["build-payload.ts", "specification-divergences.ts", "data-transfer-json.ts"],
    run: async () => {
      await import("./samples/build-payload.js");
      await import("./samples/specification-divergences.js");
      await import("./samples/data-transfer-json.js");
    },
  },
  {
    doc: "docs/wire-inspection.md",
    fixtures: ["wire-inspector.ts", "passive-validation.ts"],
    run: async () => {
      // This one defines a function, and calls none.
      await import("./samples/wire-inspector.js");
      await import("./samples/passive-validation.js");
    },
  },
];

describe.each(samples)("samples of $doc", ({ doc, fixtures, run }) => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const blocks = [...readText(doc).matchAll(/```ts\n([^]*?)```/g)].map(([, code = ""]) => code);

  it("are the fixtures that check compiles", () => {
    expect(blocks.map(toSources)).toEqual(
      fixtures.map((fixture) => readText(`packages/sdk/test/samples/${fixture}`)),
    );
  });

  it("print what their comments say", async () => {
    const log = vi.spyOn(console, "log").mockReturnValue();
    await run();
    const comments = blocks.flatMap((code) =>
      [...code.matchAll(/\/\/ (.*)\n\s*console\.log/g)].map(([, line]) => line),
    );
    expect(comments.length).toBeGreaterThan(0);
    expect(log.mock.calls.map((fields) => fields.join(" "))).toEqual(comments);
  });
});
