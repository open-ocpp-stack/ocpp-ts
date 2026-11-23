import { expect, test } from "vite-plus/test";
import { checkCommit, contributor } from "./git-fixture.mjs";

const dependabot = "dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>";
const dependabotSignOff = "dependabot[bot] <support@github.com>";
// The shape of a Dependabot message, whose "---" line is also the divider
// after which git interpret-trailers stops reading.
const dependabotMessage = [
  "build(deps-dev): Bump typescript from 6.0.3 to 7.0.2",
  "",
  "Bumps [typescript](https://github.com/microsoft/TypeScript) from 6.0.3 to 7.0.2.",
  "",
  "---",
  "updated-dependencies:",
  "- dependency-name: typescript",
  "  dependency-version: 7.0.2",
  "...",
].join("\n");
const signed = (message, signOff) => message + "\n\nSigned-off-by: " + signOff;

test.each([
  ["a contributor's own sign-off", contributor, signed("fix: a frame", contributor)],
  [
    "a contributor's sign-off after a divider line",
    contributor,
    signed("fix: a frame\n\n---\nnotes", contributor),
  ],
  ["Dependabot's sign-off", dependabot, signed(dependabotMessage, dependabotSignOff)],
])("accepts %s", (_name, author, message) => {
  const result = checkCommit("check-dco.sh", message, author);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

test.each([
  ["an unsigned contributor commit", contributor, "fix: a frame"],
  ["an unsigned Dependabot commit", dependabot, dependabotMessage],
  [
    "Dependabot's sign-off on another author's commit",
    contributor,
    signed("fix: a frame", dependabotSignOff),
  ],
  ["another sign-off on a Dependabot commit", dependabot, signed(dependabotMessage, contributor)],
  [
    "Dependabot's sign-off on a look-alike author's commit",
    "dependabot[bot] <dependabot@example.com>",
    signed(dependabotMessage, dependabotSignOff),
  ],
])("rejects %s", (_name, author, message) => {
  const result = checkCommit("check-dco.sh", message, author);
  expect(result.stderr).toContain("Missing author sign-off");
  expect(result.status).toBe(1);
});
