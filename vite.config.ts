import { configDefaults, defineConfig } from "vite-plus";

// The vendored OCA schemas are byte-identical copies and the derived ones are
// generated; scripts/provenance.mjs verifies the digests of both, which
// formatting them would break.
// Subdirectories only, so manifest.json and NOTICE.md stay formatted.
const pinnedSchemas = ["packages/sdk/schemas/*/**", "packages/sdk/derived-schemas/*/**"];

// Written by run-sdk.mjs, run-soap.mjs and run-legacy-json.mjs
// (--write-evidence) and diffed byte for byte against a fresh run by
// interop.yml: formatting them would fail CI.
const sdkEvidence = [
  "docs/interop/evidence/sdk/**",
  "docs/interop/evidence/soap/**",
  "docs/interop/evidence/soap-simulator/**",
  "docs/interop/evidence/legacy-json/**",
];

// The SOAP package's tests run on the SDK's sources, as its type check does
// (tsconfig.json `paths`): one copy of each class, whose `instanceof` holds.
const sdkSources = ["lab", "model", "rpc", "rpc/transport", "validation", "validation/v16"].map(
  (entry) => ({
    find: new RegExp(`^@open-ocpp-stack/ocpp-ts/${entry.replace("/", "\\/")}$`),
    replacement: new URL(
      `packages/sdk/src/${entry.includes("/") ? `${entry}.ts` : `${entry}/index.ts`}`,
      import.meta.url,
    ).pathname,
  }),
);

export default defineConfig({
  resolve: { alias: sdkSources },
  fmt: { ignorePatterns: [...pinnedSchemas, ...sdkEvidence] },
  lint: { ignorePatterns: pinnedSchemas },
  // Scratch copies of a test, whose relative imports do not resolve there.
  test: {
    exclude: [...configDefaults.exclude, "**/.context/**"],
    coverage: {
      // @vitest/coverage-v8 needs the version of the Vitest inside vite-plus:
      // update both together.
      provider: "v8",
      include: ["packages/sdk/src/**/*.ts", "packages/soap/src/**/*.ts"],
      exclude: [
        "packages/sdk/src/model/generated/**",
        "packages/sdk/src/validation/generated/**",
        "packages/soap/src/generated/**",
      ],
      reporter: ["text-summary", "lcov", "json-summary"],
      reportsDirectory: "coverage",
      // docs/coverage.md says where these come from and when to change them.
      thresholds: {
        lines: 98.77,
        branches: 97.18,
        functions: 99.5,
        statements: 97.92,
        "packages/sdk/src/wire/**": {
          lines: 99.5,
          branches: 99.5,
          functions: 99.5,
          statements: 99.5,
        },
        "packages/sdk/src/json-schema/**": {
          lines: 99.5,
          branches: 97.77,
          functions: 99.5,
          statements: 98.51,
        },
        "packages/sdk/src/validation/**": {
          lines: 99.1,
          branches: 98.53,
          functions: 99.5,
          statements: 99.11,
        },
      },
    },
  },
});
