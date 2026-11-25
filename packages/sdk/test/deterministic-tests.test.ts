// The tests of the sessions run in virtual time: none waits for the real one, nor
// replaces a global of the runtime.
import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vite-plus/test";

const directory = new URL("./", import.meta.url);
const files = readdirSync(directory).filter(
  (name) =>
    /^(session|rpc)-.*\.ts$/.test(name) &&
    // These are about the system scheduler, through timers of their own.
    name !== "rpc-ports.test.ts",
);

/** `setImmediate` is not one: it waits for the next turn, whatever time it takes. */
const forbidden = [
  /\b(use(Fake|Real)Timers|setSystemTime|advanceTimers\w*|runAllTimers\w*)\b/,
  /\bset(Timeout|Interval)\b/,
  /\btimers\/promises\b/,
  /\bsleep\b/,
  /\bstub(Global|Env)\b/,
  /\bspyOn\(\s*(globalThis|Date|performance|crypto|Math)\b/,
  /\b(globalThis|Date|performance|crypto|Math)(\.\w+|\[[^\]]*\])\s*=[^=]/,
  /\bMath\.random\b/,
];

it("finds the tests of the sessions", () => {
  expect(files.filter((name) => name.endsWith(".test.ts")).length).toBeGreaterThan(10);
});

it.each(files)("%s waits for no real time and patches no global", (name) => {
  const source = readFileSync(new URL(name, directory), "utf8");
  expect(forbidden.flatMap((pattern) => pattern.exec(source)?.[0] ?? [])).toEqual([]);
});

it.each([
  "vi.useFakeTimers()",
  "setTimeout(done, 10)",
  'import { setTimeout as wait } from "node:timers/promises"',
  "Date.now = () => 0",
  "globalThis.setTimeout = fake",
  "vi.spyOn(Date, 'now')",
  'vi.stubGlobal("crypto", {})',
])("would refuse %s", (source) => {
  expect(forbidden.some((pattern) => pattern.test(source))).toBe(true);
});
