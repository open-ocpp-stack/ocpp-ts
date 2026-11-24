// The files that scripts/patch-coverage.mjs measures.

export const scope = "packages/sdk/src/";
// Named in full, like in vite.config.ts: another folder of that name is measured.
export const generated = [scope + "model/generated/", scope + "validation/generated/"];
export const isGenerated = (path) => generated.some((folder) => path.startsWith(folder));
export const isSource = (path) =>
  path.startsWith(scope) && !isGenerated(path) && /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path);
