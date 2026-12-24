// Compares the xsd:anyURI check of the SOAP package (#349) with the JDK's Xerces,
// on hand-picked and generated references. Run by hand, after `bun run build`,
// with a JDK on the PATH (not in CI):
//   node scripts/measure-anyuri.mjs [samples]
// Prints every disagreement; the expected ones, where this package follows RFC
// 2396 and Xerces does not, are listed in packages/soap/test/validation.test.ts.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as fc from "fast-check";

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
const generated = await fc.sample(
  fc.array(unit, { maxLength: 8 }).map((parts) => parts.join("")),
  { numRuns: samples, seed: 42 },
);
const collapsed = (text) => text.replace(/[ \t\r\n]+/g, " ").replace(/^ | $/g, "") === text;
// XML 1.0 §2.2: a reference XML cannot carry would be the parser's refusal, not an
// anyURI verdict of Xerces, so it is not asked.
const xmlText = (text) =>
  [...text].every((char) => {
    const code = char.codePointAt(0);
    return (
      code === 0x9 ||
      code === 0xa ||
      code === 0xd ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      code >= 0x10000
    );
  });
const corpus = [...new Set([...hand, ...generated])].filter(
  (text) => collapsed(text) && xmlText(text),
);
const ours = corpus.map(
  (location) =>
    validateSoapPayload(
      dialect,
      { requester: "csms", action: "GetDiagnostics", kind: "request" },
      { location },
    ).ok,
);
const input = corpus.map((text) => Buffer.from(text, "utf8").toString("base64")).join("\n") + "\n";
// The oracle's stderr is shown: a Java failure is a failed measurement, never a verdict.
const output = execFileSync("java", [oracle], {
  input,
  encoding: "utf8",
  stdio: ["pipe", "pipe", "inherit"],
  maxBuffer: 64 * 1024 * 1024,
});
// One line per reference, "1" or "0" and nothing else: anything missing, extra or
// malformed ends the measurement rather than be read as a verdict.
const lines = output.endsWith("\n") ? output.slice(0, -1).split("\n") : output.split("\n");
if (output === "" || lines.length !== corpus.length) {
  throw new Error(
    `Xerces gave ${output === "" ? 0 : lines.length} verdicts for ${corpus.length} references`,
  );
}
const malformed = lines.findIndex((line) => line !== "0" && line !== "1");
if (malformed >= 0) {
  throw new Error(
    `Xerces verdict ${malformed + 1} is ${JSON.stringify(lines[malformed])}, not 0 or 1`,
  );
}
const theirs = lines.map((line) => line === "1");
let differences = 0;
for (const [index, text] of corpus.entries()) {
  if (ours[index] === theirs[index]) continue;
  differences += 1;
  console.log(`${JSON.stringify(text)}: package ${ours[index]}, Xerces ${theirs[index]}`);
}
console.log(`${corpus.length} references, ${differences} differences`);
