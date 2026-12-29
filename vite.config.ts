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

// The reference traces of Open OCPP Trace, checked against their digests.
const traceCorpus = ["packages/trace/test/fixtures/open-ocpp-trace/{fixtures,schema}/**"];

// The tests of the SOAP and trace packages run on the SDK's sources, as its type check does
// (tsconfig.json `paths`): one copy of each class, whose `instanceof` holds.
const sdkSources = [
  "lab",
  "model",
  "rpc",
  "rpc/testing",
  "rpc/transport",
  "transports/memory",
  "validation",
  "validation/v16",
  "validation/v21",
  "wire",
].map((entry) => ({
  find: new RegExp(`^@open-ocpp-stack/ocpp-ts/${entry.replace("/", "\\/")}$`),
  replacement: new URL(
    `packages/sdk/src/${entry.includes("/") ? `${entry}.ts` : `${entry}/index.ts`}`,
    import.meta.url,
  ).pathname,
}));

// The examples of the trace package import both packages by name.
const packageSources = [
  { find: "@open-ocpp-stack/ocpp-ts-soap/transport", path: "packages/soap/src/transport.ts" },
  { find: "@open-ocpp-stack/ocpp-ts-trace", path: "packages/trace/src/index.ts" },
].map(({ find, path }) => ({ find, replacement: new URL(path, import.meta.url).pathname }));

export default defineConfig({
  resolve: { alias: [...sdkSources, ...packageSources] },
  fmt: { ignorePatterns: [...pinnedSchemas, ...sdkEvidence, ...traceCorpus] },
  // The rules on promises read the types: a promise that nobody handles loses its
  // failure.
  lint: {
    ignorePatterns: pinnedSchemas,
    options: { typeAware: true },
    rules: {
      "typescript/await-thenable": "error",
      "typescript/no-floating-promises": "error",
      "typescript/no-misused-promises": "error",
      // `typeAware` turns these on too, and the audit of M4.5 (#405) did not keep them.
      "typescript/no-array-delete": "off",
      "typescript/no-base-to-string": "off",
      "typescript/no-duplicate-type-constituents": "off",
      "typescript/no-implied-eval": "off",
      "typescript/no-meaningless-void-operator": "off",
      "typescript/no-misused-spread": "off",
      "typescript/no-redundant-type-constituents": "off",
      "typescript/no-useless-default-assignment": "off",
      "typescript/require-array-sort-compare": "off",
      "typescript/restrict-template-expressions": "off",
      "typescript/unbound-method": "off",
    },
    // Tests give an async function where a synchronous one is expected, and await
    // plain values, to show what the SDK does with them.
    overrides: [
      {
        files: ["packages/*/test/**"],
        rules: {
          "typescript/await-thenable": "off",
          "typescript/no-misused-promises": "off",
        },
      },
    ],
  },
  // Scratch copies of a test, whose relative imports do not resolve there.
  test: {
    exclude: [...configDefaults.exclude, "**/.context/**"],
    coverage: {
      // @vitest/coverage-v8 needs the version of the Vitest inside vite-plus:
      // update both together.
      provider: "v8",
      include: [
        "packages/sdk/src/**/*.ts",
        "packages/soap/src/**/*.ts",
        "packages/trace/src/**/*.ts",
      ],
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
