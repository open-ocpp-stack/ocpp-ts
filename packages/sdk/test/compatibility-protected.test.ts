// The inventory of signed data that compatibility rules must leave alone,
// checked against the schemas that every version of the package carries.
import { describe, expect, it } from "vite-plus/test";

import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import { parsePath } from "../src/compatibility/path.js";
import { LIST_RENAMES, PROTECTED_PATHS, SAMPLED_VALUES } from "../src/compatibility/protected.js";
import type { Version } from "../src/model/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";

type Node = { readonly [key: string]: unknown };

const sets = { "1.2": v12, "1.5": v15, "1.6": v16, "2.0.1": v201, "2.1": v21 } as const;
const looksSigned = /signature|signed|signing/i;

/** Every property path of a schema, with `*` for items, and its schema. */
function* propertiesOf(document: Node): Generator<{ path: string; schema: Node }> {
  const definitions = (document["definitions"] ?? {}) as Record<string, Node>;
  const resolve = (node: Node): Node =>
    typeof node["$ref"] === "string"
      ? resolve(definitions[node["$ref"].split("/").pop() as string] as Node)
      : node;
  const visit = function* (
    node: Node,
    path: string,
    depth: number,
  ): Generator<{
    path: string;
    schema: Node;
  }> {
    const schema = resolve(node);
    if (depth > 16) return;
    if (typeof schema["items"] === "object") {
      yield* visit(schema["items"] as Node, `${path}/*`, depth + 1);
    }
    for (const [name, child] of Object.entries(
      (schema["properties"] ?? {}) as Record<string, Node>,
    )) {
      yield { path: `${path}/${name}`, schema: resolve(child) };
      yield* visit(child, `${path}/${name}`, depth + 1);
    }
  };
  yield* visit(document, "", 0);
}

/** The property paths of an action, request and response. */
function pathsOf(version: Version, action: string) {
  const set = sets[version] as unknown as Record<"request" | "response", Record<string, Node>>;
  return [set.request[action], set.response[action]].flatMap((document) =>
    document === undefined ? [] : [...propertiesOf(document)],
  );
}

const actionsOf = (version: Version) =>
  Object.keys((sets[version] as unknown as { request: object }).request);

/** The protected paths: a rule on, above or into one is refused. */
const inventoryOf = (version: Version) => [
  ...Object.entries(PROTECTED_PATHS[version]).flatMap(([action, paths]) =>
    paths.map((path) => ({ action, path })),
  ),
  ...Object.entries(SAMPLED_VALUES[version]).flatMap(([action, item]) =>
    ["value", "format"].map((name) => ({ action, path: `${item}/${name}` })),
  ),
];

const covered = (version: Version, action: string, path: string) =>
  inventoryOf(version).some(
    (entry) =>
      entry.action === action && (path === entry.path || path.startsWith(`${entry.path}/`)),
  );

describe("the inventory of signed data", () => {
  const versions = Object.keys(sets) as Version[];

  it.each(versions)("holds every property of %s whose name looks signed", (version) => {
    const missing = actionsOf(version).flatMap((action) =>
      pathsOf(version, action)
        .filter(({ path }) => looksSigned.test(path.split("/").pop() as string))
        .filter(({ path }) => !covered(version, action, path))
        .map(({ path }) => `${action} ${path}`),
    );
    expect(missing).toEqual([]);
  });

  it.each(versions)(
    "holds the value and the format of every SignedData sample of %s",
    (version) => {
      const missing = actionsOf(version).flatMap((action) =>
        pathsOf(version, action)
          .filter(
            ({ path, schema }) =>
              path.endsWith("/format") &&
              JSON.stringify(schema["enum"] ?? []).includes("SignedData"),
          )
          .flatMap(({ path }) => [path, path.replace(/format$/, "value")])
          .filter((path) => !covered(version, action, path))
          .map((path) => `${action} ${path}`),
      );
      expect(missing).toEqual([]);
    },
  );

  it.each(versions)("holds only paths that the schemas of %s have", (version) => {
    const stale = inventoryOf(version)
      .filter(({ action, path }) => !pathsOf(version, action).some((known) => known.path === path))
      .map(({ action, path }) => `${action} ${path}`);
    expect(stale).toEqual([]);
  });

  it("has signed data in each version that has some", () => {
    expect(
      Object.keys(sets).filter((version) => inventoryOf(version as Version).length > 0),
    ).toEqual(["1.5", "1.6", "2.0.1", "2.1"]);
  });
});

const rule = (action: string, path: string, to?: string) => ({
  id: "r",
  action,
  direction: "incoming-request",
  reason: "test",
  ...(to === undefined
    ? { behavior: "remove-null-optional-property", path }
    : { behavior: "rename-property", path, to }),
});
const refusal = 'Compatibility rule "r" must not change signed data or what holds it';
const define = (version: Version, ...rules: object[]) =>
  defineCompatibilityProfile({ id: "p", appliesTo: { versions: [version] }, rules } as never);

describe("defineCompatibilityProfile keeps rules off signed data", () => {
  const entries = (Object.keys(sets) as Version[]).flatMap((version) =>
    inventoryOf(version).map((entry) => ({ version, ...entry })),
  );

  const both = (attempt: object) =>
    ["incoming-request", "incoming-response"].map((direction) => ({ ...attempt, direction }));

  it.each(entries)("on and into $path of $action in $version", ({ version, action, path }) => {
    const name = path.split("/").pop() as string;
    const holder = path.slice(0, -name.length - 1);
    const attempts = [
      rule(action, path),
      rule(action, path, "other"),
      rule(action, `${path}/x`),
      rule(action, `${path}/*/x`, "y"),
      rule(action, `${holder}/Other`, name),
    ];
    for (const attempt of attempts.flatMap(both)) {
      expect(() => define(version, attempt)).toThrow(TypeError);
      expect(() => define(version, attempt)).toThrow(refusal);
    }
  });

  it.each(entries)("above $path of $action in $version", ({ version, action, path }) => {
    // The property closest above, past the lists.
    const holder = path.slice(0, path.lastIndexOf("/")).replace(/(?:\/\*)+$/, "");
    const name = holder.split("/").pop() as string;
    const attempts = [rule(action, holder), rule(action, holder, "other")];
    if (holder.includes("/", 1)) {
      attempts.push(rule(action, `${holder.slice(0, -name.length)}Other`, name));
    }
    for (const attempt of attempts.flatMap(both)) {
      expect(() => define(version, attempt)).toThrow(refusal);
    }
  });

  it.each([
    ["1.6", "MeterValues", "/meterValue/*/sampledValue/*/Format", "format"],
    ["1.6", "StopTransaction", "/transactionData/*/sampledValue/*/Value", "value"],
    ["1.5", "MeterValues", "/values/*/value/*/Value", "value"],
    ["2.0.1", "MeterValues", "/MeterValue", "meterValue"],
    ["2.0.1", "TransactionEvent", "/meterValue/*/SampledValue", "sampledValue"],
    ["2.1", "UpdateFirmware", "/Firmware", "firmware"],
  ])("by refusing a rename in %s %s from %s to %s", (version, action, path, to) => {
    expect(() => define(version as Version, rule(action, path, to))).toThrow(refusal);
  });

  it.each([
    ["any action", "Reset", "/signature", "signature"],
    ["a vendor property", "DataTransfer", "/data/SignedPayload", "SignedPayload"],
    ["a name in any case", "Reset", "/customData/SIGNINGKEY", "SIGNINGKEY"],
    ["a list of them", "Heartbeat", "/x/signatures/*/y", "signatures"],
  ])("by refusing a path through a signed name in %s", (_label, action, path, name) => {
    expect(() => define("2.0.1", rule(action, path))).toThrow(refusal);
    expect(() => define("2.0.1", rule(action, "/customData/a", name))).toThrow(refusal);
  });

  // RFC 6901 §4: `~1` is a `/` and `~0` a `~` in one name. `firmware~1signature`
  // is a single property `firmware/signature`, not the protected path: its name
  // is refused. `sig~0ned` is `sig~ned`, which is not a signed name.
  it("by reading a path through its escapes", () => {
    expect(() => define("1.6", rule("SignedUpdateFirmware", "/firmware~1signature"))).toThrow(
      refusal,
    );
    const taken = define("2.0.1", rule("Heartbeat", "/x/sig~0ned"));
    expect(taken.rules).toHaveLength(1);
    expect(parsePath("/firmware~1signature")).toEqual({
      parents: [],
      property: "firmware/signature",
    });
    expect(parsePath("/x/sig~0ned")).toEqual({ parents: ["x"], property: "sig~ned" });
    // `~1` first: `~01` is a `~` then a `1`.
    expect(parsePath("/x/sig~01ned")).toEqual({ parents: ["x"], property: "sig~1ned" });
  });

  // A rename above one was taken while a 1.5 or 1.6 SampledValue was protected
  // only on and into its value and format: it moves the item whole.
  it.each([
    ["1.6", "MeterValues", "/meterValue"],
    ["1.6", "MeterValues", "/meterValue/*/sampledValue"],
    ["1.6", "StopTransaction", "/transactionData"],
    ["1.6", "StopTransaction", "/transactionData/*/sampledValue"],
    ["1.5", "MeterValues", "/values"],
    ["1.5", "MeterValues", "/values/*/value"],
    ["1.5", "StopTransaction", "/transactionData/*/values"],
  ])(
    "by refusing a rule above a 1.5 or 1.6 SampledValue in %s %s at %s",
    (version, action, path) => {
      const name = path.split("/").pop() as string;
      const attempts = [
        rule(action, path),
        rule(action, path, "other"),
        rule(action, `${path.slice(0, -name.length)}Other`, name),
      ];
      for (const attempt of attempts.flatMap(both)) {
        expect(() => define(version as Version, attempt)).toThrow(refusal);
      }
    },
  );

  it.each([
    ["1.6", "MeterValues", "/meterValue/*/SampledValue", "sampledValue"],
    ["1.6", "MeterValues", "/MeterValue", "meterValue"],
    ["1.5", "StopTransaction", "/transactionData/*/Values", "values"],
  ])(
    "by refusing a rename above a 1.5 or 1.6 SampledValue in %s %s from %s",
    (version, action, path, to) => {
      expect(() => define(version as Version, rule(action, path, to))).toThrow(refusal);
    },
  );

  // The exception decided on #174: the GIR 1.5 spelling of the list, exactly.
  it.each(
    Object.entries(LIST_RENAMES).flatMap(([version, actions]) =>
      Object.entries(actions).flatMap(([action, renames]) =>
        renames.map(([path, to]) => [version, action, path, to] as const),
      ),
    ),
  )("and takes the rename of the list in %s %s from %s to %s", (version, action, path, to) => {
    expect(define(version as Version, rule(action, path, to)).rules).toHaveLength(1);
  });

  it("allows two renames of a list, both of 1.5", () => {
    expect(
      Object.keys(LIST_RENAMES).filter((v) => Object.keys(LIST_RENAMES[v as Version]).length > 0),
    ).toEqual(["1.5"]);
    expect(LIST_RENAMES["1.5"]).toStrictEqual({
      MeterValues: [["/values/*/values", "value"]],
      StopTransaction: [["/transactionData/*/values/*/values", "value"]],
    });
  });

  it.each([
    ["another name", "MeterValues", "/values/*/values", "other"],
    ["another case", "MeterValues", "/values/*/Values", "value"],
    ["the other way", "MeterValues", "/values/*/value", "values"],
    ["one level up", "StopTransaction", "/transactionData/*/values", "value"],
    ["a list in it", "MeterValues", "/values/*/values/*/value", "values"],
  ])("and refuses a rename of the list in 1.5 with %s: %s %s to %s", (_label, action, path, to) => {
    expect(() => define("1.5", rule(action, path, to))).toThrow(refusal);
  });

  it.each([
    ["MeterValues", "/values/*/values/*/value"],
    ["MeterValues", "/values/*/values/*/format"],
    ["StopTransaction", "/transactionData/*/values/*/values/*/value"],
  ])("and keeps rules off the SampledValues of the list in 1.5 %s at %s", (action, path) => {
    expect(() => define("1.5", rule(action, path))).toThrow(refusal);
    expect(() => define("1.5", rule(action, path, "other"))).toThrow(refusal);
  });

  it("and refuses the rename in 1.6, where the list is sampledValue", () => {
    const attempt = rule("MeterValues", "/meterValue/*/sampledValues", "sampledValue");
    expect(() => define("1.6", attempt)).toThrow(refusal);
  });

  it("and refuses it on an incoming response", () => {
    const response = {
      ...rule("MeterValues", "/values/*/values", "value"),
      direction: "incoming-response",
    };
    expect(() => define("1.5", response)).toThrow(refusal);
  });

  it.each([
    ["1.6", "MeterValues", "/meterValue/*/timestamp"],
    ["1.6", "StopTransaction", "/transactionData/*/timestamp"],
    ["1.5", "MeterValues", "/values/*/timestamp"],
  ])(
    "and takes a rule beside a 1.5 or 1.6 SampledValue in %s %s at %s",
    (version, action, path) => {
      expect(define(version as Version, rule(action, path)).rules).toHaveLength(1);
    },
  );

  it.each([
    ["2.0.1", "MeterValues", "/meterValue/*/sampledValue/*/measurand"],
    ["2.0.1", "MeterValues", "/evse"],
    ["2.0.1", "UpdateFirmware", "/firmware/location"],
    ["1.6", "MeterValues", "/meterValue/*/sampledValue/*/unit"],
    ["1.6", "SignedUpdateFirmware", "/firmware/installDateTime"],
    ["2.1", "AFRRSignal", "/signal"],
    ["2.1", "GetTariffs", "/evseId"],
  ])("and takes a rule beside it in %s %s at %s", (version, action, path) => {
    expect(define(version as Version, rule(action, path)).rules).toHaveLength(1);
  });

  // The rule before the inventory, frozen: no path it refused passes now.
  const released = (path: string, to?: string) => {
    const tokens = path.split("/").slice(1);
    return (
      tokens.slice(0, -1).includes("signedMeterValue") ||
      (to !== undefined && [tokens.at(-1), to].includes("signedMeterValue"))
    );
  };
  it("refuses all that the first rule refused", () => {
    const names = ["signedMeterValue", "value", "a"];
    const paths = names.flatMap((a) =>
      names.flatMap((b) => [`/${a}/${b}`, `/${a}/*/${b}`, `/${a}`]),
    );
    for (const version of ["1.6", "2.0.1", "2.1"] as const) {
      for (const path of paths) {
        for (const to of [undefined, "signedMeterValue", "b"]) {
          if (released(path, to)) {
            expect(() => define(version, rule("MeterValues", path, to))).toThrow(refusal);
          }
        }
      }
    }
  });
});
