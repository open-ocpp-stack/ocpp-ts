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
  test: { exclude: [...configDefaults.exclude, "**/.context/**"] },
});
