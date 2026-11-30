// What compatibility rules make of any JSON payload that a session receives. The
// oracle is strict: a session without rules, and the validator of its offer.
import fc from "fast-check";
import { describe, expect, it, vi } from "vite-plus/test";

import type { CompatibilityMode } from "../src/compatibility/index.js";
import { DEFAULT_MAX_ISSUES } from "../src/json-schema/index.js";
import { onCall, onEvent } from "../src/index.js";
import type { CapturedContent, SessionEvent } from "../src/index.js";
import { withNamedProperties } from "../src/validation/extensions.js";
import { turn } from "./call-result-error-peer.js";
import { internalsOf, profile, rulesOf } from "./compatibility-offer.js";
import { jsonOf, shortTextOf } from "./json-arbitraries.js";
import {
  PROPERTY_TEST_TIMEOUT,
  assertAsyncProperty,
  isReplay,
  propertySettings,
} from "./property-settings.js";
import { editions, watchRejections } from "./rpc-integration-pair.js";
import type { Edition } from "./rpc-integration-pair.js";
import { openPeer, untyped } from "./session-peer.js";

vi.setConfig({ testTimeout: PROPERTY_TEST_TIMEOUT });

watchRejections();

/** Runs per version. */
const RUNS = 500;

const { removeNull, rename } = rulesOf("incoming-request", "DataTransfer");
/** Some change valid requests. */
const rulesFor = (version: Edition) => [
  rename("/messageID", "messageId", undefined, "name"),
  removeNull("/messageId", undefined, "id"),
  removeNull("/data", undefined, "data"),
  rename("/data/*/old", "new", undefined, "nested"),
  removeNull("/extra", undefined, "extra"),
  removeNull("/customData", undefined, "custom"),
  // On 1.6, `data` is a text: the rule on what it holds never runs.
  ...(version === "1.6" ? [rename("/data", "messageId", undefined, "moved")] : []),
];

const text = shortTextOf(["v", "é", "\uD83D", '"', "\u0000"])();
const names = [
  "vendorId",
  "messageId",
  "messageID",
  "data",
  "extra",
  "customData",
  "old",
  "__proto__",
  "constructor",
  "toJSON",
  "",
];
const arbitrary = jsonOf(
  [null, true, 0, -0, 1.5, 1e300],
  text,
  fc.oneof(fc.constantFrom(...names), text),
);
/** Own properties, `__proto__` included, in the order drawn. */
const objectOf = (entries: readonly (readonly [string, unknown])[]) => Object.fromEntries(entries);
const request = fc
  .tuple(
    fc.boolean(),
    fc.array(
      fc.oneof(
        fc.tuple(fc.constantFrom("messageId", "messageID"), fc.oneof(text, fc.constant(null))),
        fc.tuple(fc.constantFrom("data"), fc.oneof(text, fc.constant(null), arbitrary.value)),
        fc.tuple(fc.constantFrom("extra", "customData"), fc.constant(null)),
        fc.tuple(fc.constantFrom(...names), arbitrary.value),
      ),
      { maxLength: 3 },
    ),
  )
  .map(([vendor, entries]) =>
    objectOf([...(vendor ? [["vendorId", "v"] as const] : []), ...entries]),
  );

/** A text of lists and objects, `depth` levels in all. */
const nested = (depth: number, name: string) =>
  `[{"${name}":`.repeat(depth >> 1) + (depth % 2 ? "[]" : "0") + "}]".repeat(depth >> 1);
const deep = fc
  .tuple(
    fc.constantFrom("data", "data", "extra", "__proto__"),
    fc.oneof(fc.integer({ min: 1, max: 70 }), fc.constantFrom(63, 64, 65, 5000, 100_000)),
    fc.constantFrom("old", "__proto__"),
    fc.boolean(),
  )
  .map(
    ([name, depth, inner, deviates]) =>
      `{"vendorId":"v",${deviates ? '"messageId":null,' : ""}"${name}":${nested(depth, inner)}}`,
  );

const payloads = fc.oneof(
  { arbitrary: request.map((payload) => JSON.stringify(payload)), weight: 8 },
  { arbitrary: arbitrary.value.map((payload) => JSON.stringify(payload)), weight: 2 },
  { arbitrary: deep, weight: 3 },
);

/** Deeper than a recursion can go. The order of the properties counts. */
function sameJson(left: unknown, right: unknown): boolean {
  const pairs: [unknown, unknown][] = [[left, right]];
  for (;;) {
    const pair = pairs.pop();
    if (!pair) return true;
    const [a, b] = pair;
    if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
      if (!Object.is(a, b)) return false;
      continue;
    }
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    const entries = Object.entries(a);
    const others = Object.entries(b);
    if (entries.length !== others.length) return false;
    for (const [index, [name, value]] of entries.entries()) {
      const [otherName, otherValue] = others[index] as [string, unknown];
      if (name !== otherName) return false;
      pairs.push([value, otherValue]);
    }
  }
}

const offersOf = (version: Edition) => {
  const compatibility = (mode: CompatibilityMode) =>
    internalsOf(version, { mode, profiles: [profile(version, rulesFor(version))] });
  return {
    strict: internalsOf(version),
    audit: compatibility("audit"),
    apply: compatibility("apply"),
  };
};

type CompatibilityEvent = Extract<SessionEvent, { type: "compatibility" }>;

async function receive(
  version: Edition,
  offer: ReturnType<typeof internalsOf>,
  raw: string,
  action = "DataTransfer",
  response: unknown = { status: "Accepted" },
) {
  const written: string[] = [];
  const handled: unknown[] = [];
  const events: CompatibilityEvent[] = [];
  const captured: CapturedContent[] = [];
  const capture = (content: CapturedContent) => void captured.push(content);
  const { session, listener } = openPeer(
    version,
    "csms",
    async (answer) => void written.push(answer),
    { offer: { ...offer, capture } as never },
  );
  onEvent(session, "compatibility", (event) => void events.push(event));
  untyped(onCall, session, action, (payload: unknown) => {
    handled.push(payload);
    return response;
  });
  listener.message(raw);
  await turn();
  return { written, handled, events, captured };
}

it.each(editions)(
  "play any payload as strict does, or as it accepts it, on OCPP %s",
  async (version) => {
    const offers = offersOf(version);
    const settings = propertySettings();
    const met = new Set<string>();
    await assertAsyncProperty(
      fc.asyncProperty(payloads, async (payload) => {
        const raw = `[2,"a-1","DataTransfer",${payload}]`;
        const strict = await receive(version, offers.strict, raw);
        const audit = await receive(version, offers.audit, raw);
        const apply = await receive(version, offers.apply, raw);
        const accepts = (value: unknown) =>
          offers.strict.validator.validate("DataTransfer", "request", value).ok;
        const value: unknown = JSON.parse(payload);

        expect(strict.written).toHaveLength(1);
        expect(audit.written).toEqual(strict.written);
        expect(sameJson(audit.handled, strict.handled)).toBe(true);
        // What strict hands over, and refuses, is what its validator says.
        expect(sameJson(strict.handled, accepts(value) ? [value] : [])).toBe(true);

        expect(apply.written).toHaveLength(1);
        for (const handled of apply.handled) expect(accepts(handled)).toBe(true);
        if (accepts(value)) {
          expect(apply.written).toEqual(strict.written);
          expect(sameJson(apply.handled, [value])).toBe(true);
          expect([...apply.events, ...audit.events]).toEqual([]);
          met.add(/__proto__/.test(payload) ? "accepted, with __proto__" : "accepted");
          return;
        }
        const [event] = apply.events;
        expect(audit.events.map(({ verdict }) => verdict)).toEqual(
          apply.events.map(({ verdict }) => verdict),
        );
        if (event?.verdict === "accepted") {
          const [captured] = apply.captured;
          expect(captured?.type === "compatibility" && captured.event).toBe(event);
          const { original, normalized } = captured as CapturedContent & { type: "compatibility" };
          expect(sameJson(original, value)).toBe(true);
          expect(sameJson(apply.handled, [normalized])).toBe(true);
          met.add(/__proto__/.test(payload) ? "repaired, with __proto__" : "repaired");
        } else {
          expect(apply.handled).toEqual([]);
          expect(apply.written).toEqual(strict.written);
          met.add(event ? "still refused" : payload.length > 8000 ? "too deep" : "no rule run");
        }
      }),
      RUNS,
      settings,
    );
    if (isReplay(settings)) return;
    expect([...met].sort()).toEqual(
      [
        ...(version === "1.6" ? [] : ["accepted, with __proto__"]),
        "accepted",
        "no rule run",
        ...(version === "1.6" ? [] : ["repaired, with __proto__"]),
        "repaired",
        "still refused",
        "too deep",
      ].sort(),
    );
  },
);

// Issue #196: a rename runs only on a property that a diagnostic names, and the
// validator of an offer keeps DEFAULT_MAX_ISSUES diagnostics. A property named
// past that cut is not renamed, and the message stays refused.
describe(`a rename past the ${DEFAULT_MAX_ISSUES} diagnostics of the validator`, () => {
  const { rename: renameRule } = rulesOf("incoming-request", "MeterValues");
  const offerOf = (version: Edition, mode: CompatibilityMode = "apply") =>
    internalsOf(version, {
      mode,
      profiles: [profile(version, [renameRule("/meterValue/*/time", "timestamp")])],
    });
  /** `count` meter values that spell `timestamp` as `time`: two diagnostics each. */
  const meterValues = (version: Edition, count: number, key = "time") => ({
    ...(version === "1.6" ? { connectorId: 1 } : { evseId: 1 }),
    meterValue: Array.from({ length: count }, () => ({
      [key]: "2026-01-01T00:00:00Z",
      sampledValue: [{ value: version === "1.6" ? "1" : 1 }],
    })),
  });
  /** What the rules of the offer get: the diagnostics of its validator, named. */
  const diagnosticsOf = (offer: ReturnType<typeof internalsOf>, payload: object) => {
    const result = offer.validator.validate("MeterValues", "request", payload);
    expect(result.ok).toBe(false);
    return result.ok ? [] : withNamedProperties(offer.propertyOf, result.error.diagnostics);
  };
  const receiveMeterValues = (
    version: Edition,
    offer: ReturnType<typeof internalsOf>,
    payload: object,
  ) =>
    receive(
      version,
      offer,
      `[2,"a-1","MeterValues",${JSON.stringify(payload)}]`,
      "MeterValues",
      {},
    );
  const last = DEFAULT_MAX_ISSUES / 2 - 1;

  it.each(editions)("is made up to the last diagnostic kept, on OCPP %s", async (version) => {
    const offer = offerOf(version);
    const payload = meterValues(version, DEFAULT_MAX_ISSUES / 2);

    const diagnostics = diagnosticsOf(offer, payload);
    expect(diagnostics).toHaveLength(DEFAULT_MAX_ISSUES);
    expect(diagnostics).toContainEqual(
      expect.objectContaining({ instancePath: `/meterValue/${last}`, property: "time" }),
    );
    const { handled, events } = await receiveMeterValues(version, offer, payload);
    expect(events.map(({ verdict }) => verdict)).toEqual(["accepted"]);
    expect(handled).toEqual([meterValues(version, DEFAULT_MAX_ISSUES / 2, "timestamp")]);
  });

  const modes: CompatibilityMode[] = ["apply", "audit"];
  it.each(editions.flatMap((version) => modes.map((mode) => [version, mode] as const)))(
    "is not made one item later, and the message is refused, on OCPP %s in %s",
    async (version, mode) => {
      const offer = offerOf(version, mode);
      const payload = meterValues(version, DEFAULT_MAX_ISSUES / 2 + 1);

      const diagnostics = diagnosticsOf(offer, payload);
      expect(diagnostics.filter(({ keyword }) => keyword !== "maxIssues")).toHaveLength(
        DEFAULT_MAX_ISSUES,
      );
      expect(diagnostics.map(({ instancePath }) => instancePath)).not.toContain(
        `/meterValue/${last + 1}`,
      );
      const strict = await receiveMeterValues(version, internalsOf(version), payload);
      const { written, handled, events } = await receiveMeterValues(version, offer, payload);
      expect(events.map(({ verdict }) => verdict)).toEqual(["refused"]);
      expect(handled).toEqual([]);
      expect(written).toEqual(strict.written);
      // The 1.6 spelling, as the codec keeps it.
      const code =
        version === "1.6" ? "OccurenceConstraintViolation" : "OccurrenceConstraintViolation";
      expect(written.map((answer) => JSON.parse(answer).slice(0, 3))).toEqual([[4, "a-1", code]]);
    },
  );
});
