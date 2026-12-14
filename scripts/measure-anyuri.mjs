// Compares the xsd:anyURI check of the SOAP package (#349) with the JDK's Xerces,
// on hand-picked and generated references. Run by hand, after `bun run build`,
// with a JDK on the PATH (not in CI):
//   node scripts/measure-anyuri.mjs [samples]
// Prints every disagreement; the expected ones, where this package follows RFC
// 2396 and Xerces does not, are listed in packages/soap/test/validation.test.ts.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fc from "fast-check";

const { validateSoapPayload } = await import("../packages/soap/dist/index.js");
const { dialect } = await import("../packages/soap/dist/v16.js");

const samples = Number(process.argv[2] ?? 20_000);
const oracle = fileURLToPath(new URL("soap/AnyUriOracle.java", import.meta.url));
const hand = [
  "",
  "a",
  "?q",
  "#f",
  "a#b#c",
  "%",
  "%4",
  "%41",
  "%zz",
  "a:",
  "a:b",
  "1a:b",
  "//",
  "///",
  "http://[::1]:80/",
  "http://[1:2:3:4:5:6:7:8:9]",
  "http://[::ffff:1.2.3.4]/",
  "http://[1.2.3.4::]/",
  "http://[::256.1.1.1]/",
  "http://[::01.1.1.1]/",
  "http://a[b]/",
  "/a[b]",
  "a?[x]",
  "a#[x]",
  "a:[b]",
  "mailto:a@b",
  "é",
  "a b",
  "{x}",
  "a|b",
  "a\\b",
  "a^b",
  "a`b",
  'a"b',
  "a<b",
  "http://x:abc/",
];
const unit = fc.constantFrom(
  ..."aZ09:/?#[]@%!$&'()*+,;=-._~ \"<>\\^`{|}é".split(""),
  "%41",
  "%g1",
  "::",
  "//",
  "1.2.3.4",
  "http:",
  "[::1]",
);
const generated = fc.sample(
  fc.array(unit, { maxLength: 8 }).map((parts) => parts.join("")),
  { numRuns: samples, seed: 42 },
);
const collapsed = (text) => text.replace(/[ \t\r\n]+/g, " ").replace(/^ | $/g, "") === text;
const corpus = [...new Set([...hand, ...generated])].filter(collapsed);
const ours = corpus.map(
  (location) =>
    validateSoapPayload(
      dialect,
      { requester: "csms", action: "GetDiagnostics", kind: "request" },
      {
        location,
      },
    ).ok,
);
const input = corpus.map((text) => Buffer.from(text, "utf8").toString("base64")).join("\n") + "\n";
const theirs = execFileSync("java", [oracle], {
  input,
  encoding: "utf8",
  stdio: ["pipe", "pipe", "ignore"],
})
  .trim()
  .split("\n")
  .map((line) => line === "1");
const differences = corpus.filter((_, index) => ours[index] !== theirs[index]);
for (const text of differences) {
  console.log(
    `${JSON.stringify(text)}: package ${ours[corpus.indexOf(text)]}, Xerces ${!ours[corpus.indexOf(text)]}`,
  );
}
console.log(`${corpus.length} references, ${differences.length} differences`);
