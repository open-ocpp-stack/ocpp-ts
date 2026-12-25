import { expect } from "vite-plus/test";

/** What an `invalid-payload` event tells of a payload that the session refuses with `code`. */
export const refusedWith = (code: string) => ({
  failure: expect.objectContaining({
    code,
    diagnostics: expect.arrayContaining([expect.objectContaining({ code })]),
  }),
  delivered: false,
});
