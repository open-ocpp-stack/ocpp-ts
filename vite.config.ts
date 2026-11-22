import { defineConfig } from "vite-plus";

// The vendored OCA schemas are byte-identical copies verified by
// scripts/provenance.mjs: formatting or linting them would break their digests.
const vendoredSchemas = [
  "packages/sdk/schemas/v16/**",
  "packages/sdk/schemas/v201/**",
  "packages/sdk/schemas/v21/**",
];

export default defineConfig({
  fmt: { ignorePatterns: vendoredSchemas },
  lint: { ignorePatterns: vendoredSchemas },
});
