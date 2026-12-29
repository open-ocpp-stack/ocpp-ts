// The files that scripts/patch-coverage.mjs measures.

export const scopes = ["packages/sdk/src/", "packages/soap/src/", "packages/trace/src/"];
// Named in full, like in vite.config.ts: another folder of that name is measured.
export const generated = [
  "packages/sdk/src/model/generated/",
  "packages/sdk/src/validation/generated/",
  "packages/soap/src/generated/",
];
export const isGenerated = (path) => generated.some((folder) => path.startsWith(folder));
export const isSource = (path) =>
  scopes.some((scope) => path.startsWith(scope)) &&
  !isGenerated(path) &&
  /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path);
