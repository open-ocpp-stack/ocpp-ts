import { defineConfig } from "vite-plus";

// The vendored OCA schemas are byte-identical copies verified by
// scripts/provenance.mjs: formatting or linting them would break their digests.
// Subdirectories only, so manifest.json and NOTICE.md stay formatted.
const vendoredSchemas = ["packages/sdk/schemas/*/**"];

export default defineConfig({
  fmt: { ignorePatterns: vendoredSchemas },
  lint: { ignorePatterns: vendoredSchemas },
});
