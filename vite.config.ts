import { configDefaults, defineConfig } from "vite-plus";

// The vendored OCA schemas are byte-identical copies and the derived ones are
// generated; scripts/provenance.mjs verifies the digests of both, which
// formatting them would break.
// Subdirectories only, so manifest.json and NOTICE.md stay formatted.
const pinnedSchemas = ["packages/sdk/schemas/*/**", "packages/sdk/derived-schemas/*/**"];

export default defineConfig({
  fmt: { ignorePatterns: pinnedSchemas },
  lint: { ignorePatterns: pinnedSchemas },
  // Scratch copies of a test, whose relative imports do not resolve there.
  test: {
    exclude: [...configDefaults.exclude, "**/.context/**"],
    coverage: {
      // @vitest/coverage-v8 needs the version of the Vitest inside vite-plus:
      // update both together.
      provider: "v8",
      include: ["packages/sdk/src/**/*.ts"],
      exclude: ["packages/sdk/src/model/generated/**", "packages/sdk/src/validation/generated/**"],
      reporter: ["text-summary", "lcov", "json-summary"],
      reportsDirectory: "coverage",
      // docs/coverage.md says where these come from and when to change them.
      thresholds: {
        lines: 98.77,
        branches: 97.07,
        functions: 99.5,
        statements: 97.82,
        "packages/sdk/src/wire/**": {
          lines: 99.5,
          branches: 99.5,
          functions: 99.5,
          statements: 99.5,
        },
        "packages/sdk/src/json-schema/**": {
          lines: 99.5,
          branches: 97.52,
          functions: 99.5,
          statements: 98.26,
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
