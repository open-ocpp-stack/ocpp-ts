// Compatibility rules on the replies a session receives: when they run, what the
// caller gets and what is reported.
import { describe, expect, it } from "vite-plus/test";

import type { CompatibilityMode } from "../src/compatibility/index.js";
import { call, onEvent } from "../src/index.js";
import type { CapturedContent, Result, Role, SessionEvent } from "../src/index.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import { MAX_RULE_VALUES } from "../src/rpc/compatibility.js";
import type { OfferCompatibility } from "../src/rpc/compatibility.js";
import type { CallHistory } from "../src/rpc/engine.js";
import { createHistory } from "../src/rpc/history.js";
import { defineDataTransfer } from "../src/validation/index.js";
import { everywhere, exchanges, open as openPeer, roles } from "./call-result-error-peer.js";
import { acceptLong, internalsOf, profile, rulesOf } from "./compatibility-offer.js";
import { isDeepFrozen } from "./deep-frozen.js";
import { watchRejections } from "./rpc-integration-pair.js";
import type { Edition } from "./rpc-integration-pair.js";
import { reported, untyped } from "./session-peer.js";

watchRejections();

type Options = NonNullable<Parameters<typeof openPeer>[2]>;
type CompatibilityEvent = Extract<SessionEvent, { type: "compatibility" }>;
type Outcome = Result<Record<string, unknown>, { readonly failure?: { diagnostics: unknown[] } }>;

const modes = ["strict", "audit", "apply"] as const;
const running = ["audit", "apply"] as const;

function open(
  version: Edition,
  role: Role,
  offer: OfferInternals,
  options: Omit<Options, "offer"> = {},
) {
  const captured: Extract<CapturedContent, { type: "compatibility" }>[] = [];
  const capture = (content: CapturedContent) => {
    if (content.type === "compatibility") captured.push(content);
  };
  const peer = openPeer(version, role, { ...options, offer: { ...offer, capture } as never });
  return {
    ...peer,
    /** What the capture of the offer gets, in order. */
    captured,
    outcome: peer.call as () => Promise<Outcome>,
    events: () =>
      peer.all.filter((event): event is CompatibilityEvent => event.type === "compatibility"),
    /** All that happened but the `compatibility` events. */
    others: () => peer.all.map(reported).filter(({ type }) => type !== "compatibility"),
    types: () => peer.faults().map(({ type }) => type),
  };
}

/** The exchange of `role`, and a response of the peer whose one property has another name. */
function renamed(version: Edition, role: Role) {
  const { action, response } = exchanges[role](version);
  const [[key, value]] = Object.entries(response) as [[string, unknown]];
  const { removeNull, rename } = rulesOf("incoming-response", action);
  return {
    action,
    response,
    key,
    received: { old: value },
    rule: rename("/old", key),
    removeNull: removeNull(`/${key}`),
    offer: (mode: CompatibilityMode, ...rules: readonly object[]) =>
      internalsOf(version, { mode, profiles: [profile(version, rules)] }),
  };
}

const late = (action: string, reply = "late", messageType = 3) => ({
  type: "late-response",
  messageType,
  messageId: "1",
  ...(reply !== "unmatched" && { action }),
  reply,
});

/** An offer whose validator runs `before` on each check of a response. */
function watching(offer: OfferInternals, before: (count: number) => void): OfferInternals {
  let count = 0;
  const validate = ((...given: Parameters<typeof offer.validator.validate>) => {
    if (given[1] === "response") before((count += 1));
    return offer.validator.validate(...given);
  }) as typeof offer.validator.validate;
  return { ...offer, validator: { ...offer.validator, validate } };
}

describe.each(everywhere)("on $version, a $role", ({ version, role, answers }) => {
  const { action, response, key, received, rule, removeNull, offer } = renamed(version, role);
  const refusal = (code: string) => (answers ? [[5, "1", code, "", {}]] : []);

  it("takes the CALLRESULT that the rules make valid, and answers nothing", async () => {
    const x = open(version, role, offer("apply", rule));
    const outcome = x.outcome();
    await x.receive([3, "1", received]);
    await expect(outcome).resolves.toEqual({ ok: true, value: response });
    expect(x.written).toHaveLength(1);
    expect(x.faults()).toEqual([
      {
        type: "compatibility",
        messageType: 3,
        messageId: "1",
        action,
        mode: "apply",
        verdict: "accepted",
        failure: expect.objectContaining({ version, action, kind: "response" }),
        rules: [{ profile: "test-profile", rule: "rename", status: "applied", matches: 1 }],
      },
    ]);
    expect(x.captured).toEqual([
      {
        type: "compatibility",
        event: x.events()[0],
        original: received,
        failure: expect.objectContaining({ version, action, kind: "response" }),
        normalized: response,
      },
    ]);
  });

  it("refuses it in audit as in strict, and says what apply would do", async () => {
    const [strict, audit] = (["strict", "audit"] as const).map((mode) =>
      open(version, role, offer(mode, rule)),
    ) as [ReturnType<typeof open>, ReturnType<typeof open>];
    const outcomes = [strict, audit].map((x) => x.outcome());
    await strict.receive();
    for (const x of [strict, audit]) await x.receive([3, "1", received]);
    const [expected, given] = (await Promise.all(outcomes)) as [Outcome, Outcome];
    expect(expected).toMatchObject({ ok: false, error: { kind: "invalid-response" } });
    expect(given).toEqual(expected);
    expect(audit.written).toEqual(strict.written);
    expect(audit.sent(5)).toHaveLength(answers ? 1 : 0);
    expect(audit.others()).toEqual(strict.others());
    expect(audit.types()).toEqual(["compatibility", "invalid-response"]);
    expect(audit.events()[0]).toMatchObject({
      messageType: 3,
      mode: "audit",
      verdict: "accepted",
      rules: [{ status: "would-apply", matches: 1 }],
    });
    expect(audit.captured).toEqual([
      {
        type: "compatibility",
        event: audit.events()[0],
        original: received,
        failure: expect.anything(),
        normalized: response,
      },
    ]);
    expect(strict.captured).toEqual([]);
  });

  it.each(running)(
    "refuses in %s what the rules leave invalid, with its first failure",
    async (mode) => {
      const x = open(version, role, offer(mode, removeNull));
      const outcome = x.outcome();
      await x.receive([3, "1", { [key]: null }]);
      // What the rule leaves lacks a required property: another code.
      const failure = { kind: "response", code: "TypeConstraintViolation" };
      const message = "CALLRESULT payload is invalid: TypeConstraintViolation";
      await expect(outcome).resolves.toMatchObject({
        ok: false,
        error: { kind: "invalid-response", message, failure },
      });
      expect(x.written.slice(1)).toEqual(refusal("TypeConstraintViolation"));
      expect(x.types()).toEqual(["compatibility", "invalid-response"]);
      expect(x.events()[0]).toMatchObject({ verdict: "refused", failure });
      expect(x.captured[0]).toMatchObject({ original: { [key]: null }, normalized: {} });
    },
  );

  it("refuses it as at first when the second validation throws", async () => {
    const x = open(
      version,
      role,
      watching(offer("apply", removeNull), (count) => {
        if (count === 2) throw new Error("schema");
      }),
    );
    const outcome = x.outcome();
    await x.receive([3, "1", { [key]: null }]);
    await expect(outcome).resolves.toMatchObject({
      error: { failure: { code: "TypeConstraintViolation" } },
    });
    expect(x.written.slice(1)).toEqual(refusal("TypeConstraintViolation"));
    expect(x.events()[0]?.verdict).toBe("refused");
  });

  it.each([
    ["apply", "completed", ["compatibility"]],
    ["audit", "failed", ["compatibility", "invalid-response"]],
  ] as const)("tells in %s once the CALL is %s", async (mode, state, types) => {
    const x = open(version, role, offer(mode, rule));
    const operation = x.submit();
    const states: string[] = [];
    onEvent(x.session, "compatibility", () => void states.push(operation.state));
    await x.receive([3, "1", received]);
    expect(states).toEqual([state]);
    expect(x.types()).toEqual(types);
  });

  it("gives the caller a copy, and no event or capture shows a change to it", async () => {
    // 1.6 has no custom data: its response is flat.
    const custom = { vendorId: "v", list: [1] };
    const rest = version === "1.6" ? {} : { customData: custom };
    const x = open(version, role, offer("apply", rule));
    const outcome = x.outcome();
    await x.receive([3, "1", { ...received, ...rest }]);
    const result = await outcome;
    if (!result.ok) throw new Error("Expected a success");
    const { value } = result as { value: { customData?: typeof custom; [name: string]: unknown } };
    value.customData?.list.push(2);
    value[key] = "changed";
    const [event] = x.events();
    const [captured] = x.captured;
    expect([event, captured].every(isDeepFrozen)).toBe(true);
    expect(captured?.original).toEqual({ ...received, ...rest });
    expect(captured?.normalized).toEqual({ ...response, ...rest });
  });

  it.each(running)("gives a failure of its own to the caller in %s", async (mode) => {
    const x = open(version, role, offer(mode, removeNull));
    const outcome = x.outcome();
    await x.receive([3, "1", { [key]: null }]);
    const result = await outcome;
    if (result.ok) throw new Error("Expected a failure");
    result.error.failure!.diagnostics.length = 0;
    expect(x.events()[0]?.failure?.diagnostics.length).toBeGreaterThan(0);
  });

  it.each(modes)("settles a CALLRESULT nested 100,000 deep in %s", async (mode) => {
    const x = open(version, role, offer(mode, rule));
    const outcome = x.outcome();
    const deep = '{"a":'.repeat(100_000) + "1" + "}".repeat(100_000);
    x.listener.message(`[3,"1",{"old":1,"extra":${deep}}]`);
    await expect(outcome).resolves.toMatchObject({
      error: { kind: "invalid-response", failure: { kind: "response" } },
    });
    await x.receive();
    expect(x.types()).toEqual(["invalid-response"]);
    expect(x.sent(5)).toHaveLength(answers ? 1 : 0);
  });

  it.each<[string, readonly object[], readonly unknown[]]>([
    ["a valid CALLRESULT", [rule], [3, "1", response]],
    ["a CALLRESULT of null", [rule], [3, "1", null]],
    ["a CALLRESULT of a list", [rule], [3, "1", [received]]],
    ["a CALLRESULT that the codec refuses", [rule], [3, "1", received, {}]],
    ["a CALLERROR", [rule], [4, "1", "InternalError", "", received]],
    ["a CALLRESULT of another CALL", [rule], [3, "other", received]],
    [
      "a CALLRESULT whose action has rules for requests only",
      [{ ...rule, direction: "incoming-request" }],
      [3, "1", received],
    ],
    [
      "a CALLRESULT whose action has none",
      [{ ...rule, action: "DataTransfer" }],
      [3, "1", received],
    ],
  ])("runs no rule on %s", async (_label, rules, frame) => {
    const [strict, apply] = (["strict", "apply"] as const).map((mode) =>
      open(version, role, offer(mode, ...rules)),
    ) as [ReturnType<typeof open>, ReturnType<typeof open>];
    const ends: unknown[] = [];
    for (const x of [strict, apply]) {
      const operation = x.submit();
      void operation.outcome.then((outcome) => ends.push(outcome));
      await x.receive(frame);
      ends.push(operation.state);
    }
    expect(ends.slice(ends.length / 2)).toEqual(ends.slice(0, ends.length / 2));
    expect(apply.written).toEqual(strict.written);
    expect(apply.all.map(reported)).toEqual(strict.all.map(reported));
  });

  it("runs no rule on a CALLRESULT whose first validation throws", async () => {
    const x = open(
      version,
      role,
      watching(offer("apply", rule), () => {
        throw new Error("schema");
      }),
    );
    const outcome = x.outcome();
    await x.receive([3, "1", received]);
    await expect(outcome).resolves.toMatchObject({ error: { kind: "invalid-response" } });
    expect(x.types()).toEqual(["invalid-response"]);
    expect(x.written.slice(1)).toEqual(refusal("InternalError"));
  });

  it.each(running)("runs no rule on a duplicate in %s", async (mode) => {
    const x = open(version, role, offer(mode, rule));
    const outcome = x.outcome();
    await x.receive([3, "1", response], [3, "1", received]);
    await outcome;
    expect(x.faults()).toEqual([late(action, "duplicate")]);
    expect(x.written).toHaveLength(1);
  });

  it.each(modes)("checks a late CALLRESULT with the rules on 2.1 only, in %s", async (mode) => {
    const x = open(version, role, offer(mode, rule));
    const operation = x.submit();
    await x.receive();
    operation.cancel();
    await x.receive([3, "1", received], [3, "1", received]);
    const reported = answers && mode !== "strict";
    expect(x.types()).toEqual([
      "unanswered-call",
      "late-response",
      ...(reported ? ["compatibility"] : []),
      "late-response",
    ]);
    const notFrames = x
      .others()
      .filter(({ type }) => type !== "frame" && type !== "message-queued");
    expect(notFrames).toEqual([
      expect.objectContaining({ type: "unanswered-call", reason: "canceled" }),
      late(action),
      late(action, "duplicate"),
    ]);
    expect(x.events().map((event) => [event.messageType, event.action, event.verdict])).toEqual(
      reported ? [[3, action, "accepted"]] : [],
    );
    expect(x.captured).toEqual(
      reported
        ? [
            {
              type: "compatibility",
              event: x.events()[0],
              original: received,
              failure: expect.anything(),
              normalized: response,
            },
          ]
        : [],
    );
    expect(x.sent(5)).toHaveLength(answers && mode !== "apply" ? 1 : 0);
    expect(operation.state).toBe("outcome-unknown");
  });

  it("tells once of a CALLRESULT whose check ends its CALL: after it is late", async () => {
    let cancel = () => {};
    const x = open(
      version,
      role,
      watching(offer("apply", rule), () => cancel()),
    );
    const operation = x.submit();
    await x.receive();
    cancel = () => operation.cancel();
    await x.receive([3, "1", received]);
    expect(x.types()).toEqual([
      "unanswered-call",
      "late-response",
      ...(answers ? ["compatibility"] : []),
    ]);
    expect(operation.state).toBe("outcome-unknown");
  });
});

describe.each(roles)("on 2.1, a %s", (role) => {
  const { action, received, rule, key, removeNull, offer } = renamed("2.1", role);
  const canceled = async (x: ReturnType<typeof open>) => {
    const operation = x.submit();
    await x.receive();
    operation.cancel();
  };

  it.each(running)(
    "answers a late CALLRESULT left invalid with its first code in %s",
    async (mode) => {
      const x = open("2.1", role, offer(mode, removeNull));
      await canceled(x);
      await x.receive([3, "1", { [key]: null }]);
      expect(x.sent(5)).toEqual([[5, "1", "TypeConstraintViolation", "", {}]]);
      expect(x.types()).toEqual(["unanswered-call", "late-response", "compatibility"]);
      expect(x.events()[0]?.verdict).toBe("refused");
    },
  );

  it("says nothing of a late one when a listener has ended the connection", async () => {
    const x = open("2.1", role, offer("audit", rule));
    await canceled(x);
    onEvent(x.session, "late-response", () => x.listener.closed());
    await x.receive([3, "1", received]);
    expect(x.types()).toEqual(["unanswered-call", "late-response"]);
    expect(x.sent(5)).toEqual([]);
  });

  // #193: its report and its `invalid-response` followed the end.
  it("tells nothing of the one whose settlement has the next CALL end the connection", async () => {
    let close = () => {};
    const x = open("2.1", role, offer("audit", rule), {
      write: async ([, id]) => {
        if (id === "2") close();
      },
    });
    const outcome = x.outcome();
    await x.receive();
    const next = x.submit();
    close = () => x.listener.closed();
    await x.receive([3, "1", received]);
    // The write of the next CALL ends it before the reply is reported: it still settles.
    await expect(outcome).resolves.toMatchObject({ error: { kind: "invalid-response" } });
    // Nothing of the reply: the event is that of the next CALL.
    expect(x.types()).toEqual(["unanswered-call"]);
    expect(x.sent(5)).toEqual([]);
    expect(next.state).toBe("outcome-unknown");
  });

  // #193, reproduced: an `invalid-response` followed the end.
  it("settles and reports no more when a listener of the event ends the connection", async () => {
    const x = open("2.1", role, offer("audit", rule));
    const outcome = x.outcome();
    onEvent(x.session, "compatibility", () => x.listener.closed());
    await x.receive([3, "1", received]);
    await expect(outcome).resolves.toMatchObject({ error: { kind: "invalid-response" } });
    expect(x.types()).toEqual(["compatibility"]);
    expect(x.sent(5)).toEqual([]);
  });

  it.each(["1.6", "2.0.1", "2.1"] as const)(
    "runs no rule on a reply to a CALL of another connection of %s",
    async (from) => {
      const history: CallHistory = createHistory();
      const old = open(from, role, internalsOf(from), { history });
      old.submit();
      await old.receive();
      const x = open("2.1", role, offer("apply", rule), { history });
      await x.receive([3, "1", received]);
      expect(x.faults()).toEqual([late(action, "unmatched")]);
      expect(x.types()).toEqual(["late-response"]);
      expect(x.written).toEqual([]);
    },
  );
});

it("a normalized DataTransfer response is checked by the schema of its request", async () => {
  const schema = (type: string) => ({ $schema: "http://json-schema.org/draft-06/schema#", type });
  const { rename } = rulesOf("incoming-response", "DataTransfer");
  const x = open(
    "2.0.1",
    "station",
    internalsOf(
      "2.0.1",
      { mode: "apply", profiles: [profile("2.0.1", [rename("/info", "data")])] },
      {
        dataTransfer: [
          defineDataTransfer({
            vendorId: "v",
            messageId: "m",
            request: schema("object"),
            response: schema("integer"),
          }),
        ],
      },
    ),
  );
  const request = { vendorId: "v", messageId: "m", data: {} };
  const transfer = () => untyped(call, x.session, "DataTransfer", request) as Promise<Outcome>;
  const refused = transfer();
  await x.receive([3, "1", { status: "Accepted", info: "text" }]);
  await expect(refused).resolves.toMatchObject({ error: { kind: "invalid-response" } });
  const accepted = transfer();
  await x.receive([3, "2", { status: "Accepted", info: 1 }]);
  await expect(accepted).resolves.toEqual({ ok: true, value: { status: "Accepted", data: 1 } });
  expect(x.events().map(({ verdict }) => verdict)).toEqual(["refused", "accepted"]);
});

it("a normalized response keeps an own __proto__ and an infinite number", async () => {
  const { rename } = rulesOf("incoming-response", "DataTransfer");
  const x = open(
    "2.1",
    "csms",
    internalsOf("2.1", { mode: "apply", profiles: [profile("2.1", [rename("/info", "data")])] }),
  );
  const outcome = untyped(call, x.session, "DataTransfer", { vendorId: "v" }) as Promise<Outcome>;
  x.listener.message('[3,"1",{"status":"Accepted","info":{"__proto__":{"a":1},"n":1e400}}]');
  const result = await outcome;
  if (!result.ok) throw new Error("Expected a success");
  const data = result.value["data"] as object;
  expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
  expect(Object.entries(data)).toEqual([
    ["__proto__", { a: 1 }],
    ["n", Infinity],
  ]);
});

describe.each(roles)("a CALLRESULT of more than 50,000 values, to a %s", (role) => {
  const { rename } = rulesOf("incoming-response", "DataTransfer");
  const profiles = [profile("2.1", [rename("/State", "status")])];
  const transfer = (x: ReturnType<typeof open>) =>
    untyped(call, x.session, "DataTransfer", { vendorId: "v" }) as Promise<Outcome>;
  const zeros = (count: number) => Array.from({ length: count }, () => 0);
  // Two values, and those that `data` holds.
  const response = (count: number) => ({ State: "Accepted", data: zeros(count) });

  it.each(running)("is refused as in strict, without an event, in %s", async (mode) => {
    const [strict, x] = (["strict", mode] as const).map((of) =>
      open("2.1", role, internalsOf("2.1", { mode: of, profiles })),
    ) as [ReturnType<typeof open>, ReturnType<typeof open>];
    const outcomes = [strict, x].map(transfer);
    await strict.receive();
    for (const peer of [strict, x]) await peer.receive([3, "1", response(49_999)]);
    const [expected, given] = await Promise.all(outcomes);
    expect(expected).toMatchObject({ ok: false, error: { kind: "invalid-response" } });
    expect(given).toEqual(expected);
    expect(x.written).toEqual(strict.written);
    expect(x.all.map(reported)).toEqual(strict.all.map(reported));
  });

  it.each(running)("gets its rules with 50,000 of them, in %s", async (mode) => {
    const x = open("2.1", role, internalsOf("2.1", { mode, profiles }));
    const outcome = transfer(x);
    await x.receive([3, "1", response(49_998)]);
    expect((await outcome).ok).toBe(mode === "apply");
    expect(x.events()).toMatchObject([{ mode, verdict: "accepted" }]);
  });
});

describe.each(roles)("the rules of a CALLRESULT times its values, to a %s", (role) => {
  const { rename, removeNull } = rulesOf("incoming-response", "DataTransfer");
  // Ten rules: one that renames State, and nine that match nothing.
  const profiles = [
    profile("2.1", [
      rename("/State", "status"),
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((index) =>
        removeNull(`/x${index}`, "DataTransfer", `x${index}`),
      ),
    ]),
  ];
  const transfer = (x: ReturnType<typeof open>) =>
    untyped(call, x.session, "DataTransfer", { vendorId: "v" }) as Promise<Outcome>;
  /** `values` values: two, and a list of `values - 2` zeros. */
  const response = (values: number) => ({
    State: "Accepted",
    data: Array.from({ length: values - 2 }, () => 0),
  });

  it.each(running)("run at the budget, in %s", async (mode) => {
    const x = open("2.1", role, internalsOf("2.1", { mode, profiles }));
    const outcome = transfer(x);
    await x.receive([3, "1", response(MAX_RULE_VALUES / 10)]);
    expect((await outcome).ok).toBe(mode === "apply");
    expect(x.events()).toMatchObject([{ mode, verdict: "accepted" }]);
    expect(x.events()[0]?.rules).toHaveLength(10);
  });

  it.each(running)("leave a CALLRESULT past it refused as in strict, in %s", async (mode) => {
    const [strict, x] = (["strict", mode] as const).map((of) =>
      open("2.1", role, internalsOf("2.1", { mode: of, profiles })),
    ) as [ReturnType<typeof open>, ReturnType<typeof open>];
    const outcomes = [strict, x].map(transfer);
    await strict.receive();
    const payload = response(MAX_RULE_VALUES / 10 + 1);
    for (const peer of [strict, x]) await peer.receive([3, "1", payload]);
    const [expected, given] = await Promise.all(outcomes);
    expect(expected).toMatchObject({ ok: false, error: { kind: "invalid-response" } });
    expect(given).toEqual(expected);
    expect(x.written).toEqual(strict.written);
    expect(x.others()).toEqual(strict.all.map(reported));
    expect(x.events()).toEqual([
      expect.objectContaining({ mode, verdict: "over-budget", rules: [] }),
    ]);
    expect(x.captured).toEqual([
      {
        type: "compatibility",
        event: x.events()[0],
        original: payload,
        failure: expect.objectContaining({
          version: "2.1",
          action: "DataTransfer",
          kind: "response",
        }),
      },
    ]);
  });
});

describe.each(everywhere)(
  "rules that throw leave a reply refused as in strict, on $version to a $role",
  ({ version, role }) => {
    const { received } = renamed(version, role);
    const fail = () => {
      throw new Error("review");
    };
    it.each([
      ["a CALLRESULT", [3, "1", received]],
      ...(version === "1.6"
        ? []
        : [["a long description", [4, "1", "InternalError", "x".repeat(256), {}]] as const]),
    ] as const)("%s", async (_label, frame) => {
      const compatibility: OfferCompatibility = { review: fail, reviewLongError: fail };
      const strict = open(version, role, internalsOf(version));
      const x = open(version, role, { ...internalsOf(version), compatibility });
      const outcomes = [strict, x].map((peer) => peer.outcome());
      await strict.receive();
      for (const peer of [strict, x]) await peer.receive(frame);
      const [expected, given] = await Promise.all(outcomes);
      expect(expected).toMatchObject({ ok: false, error: { kind: "invalid-response" } });
      expect(given).toEqual(expected);
      expect(x.written).toEqual(strict.written);
      expect(x.all.map(reported)).toEqual(strict.all.map(reported));
    });
  },
);

const modern = everywhere.filter(({ version }) => version !== "1.6");

describe.each(modern)(
  "a CALLERROR with a long description, on $version to a $role",
  ({ version, role }) => {
    const { action, received, offer } = renamed(version, role);
    const long = "x".repeat(256);
    const details = { kept: [1] };
    const frame = (description: unknown = long, code: unknown = "InternalError") => [
      4,
      "1",
      code,
      description,
      details,
    ];
    const rule = acceptLong(action);
    const pair = (mode: CompatibilityMode, ...rules: readonly object[]) =>
      (["strict", mode] as const).map((of) => open(version, role, offer(of, ...rules))) as [
        ReturnType<typeof open>,
        ReturnType<typeof open>,
      ];

    it.each([
      ["one character", long],
      ["many", "x".repeat(10_000)],
      ["one UTF-16 code unit", "\u{1F50C}".repeat(128)],
    ])("settles its CALL whole in apply, beyond the limit by %s", async (_label, description) => {
      const x = open(version, role, offer("apply", rule));
      const operation = x.submit();
      const states: string[] = [];
      onEvent(x.session, "compatibility", () => void states.push(operation.state));
      await x.receive(frame(description));
      await expect(operation.outcome).resolves.toEqual({
        ok: false,
        error: { kind: "remote", code: "InternalError", description, details },
      });
      expect(states).toEqual(["failed"]);
      expect(x.written).toHaveLength(1);
      expect(x.faults()).toEqual([
        { type: "refused-frame", reason: "invalid-error", messageType: 4, messageId: "1" },
        {
          type: "compatibility",
          messageType: 4,
          messageId: "1",
          action,
          mode: "apply",
          verdict: "accepted",
          rules: [{ profile: "test-profile", rule: "long", status: "applied", matches: 1 }],
        },
      ]);
      expect(isDeepFrozen(x.events()[0])).toBe(true);
      // A CALLERROR has no payload to capture, and its caller gets it whole.
      expect(x.captured).toEqual([]);
    });

    it("is refused in audit as in strict, and its event says what apply would do", async () => {
      const [strict, audit] = pair("audit", rule);
      const outcomes = [strict, audit].map((x) => x.outcome());
      await strict.receive();
      for (const x of [strict, audit]) await x.receive(frame());
      const [expected, given] = await Promise.all(outcomes);
      expect(expected).toMatchObject({ ok: false, error: { kind: "invalid-response" } });
      expect(given).toEqual(expected);
      expect(audit.written).toEqual(strict.written);
      expect(audit.others()).toEqual(strict.others());
      expect(audit.types()).toEqual(["refused-frame", "compatibility", "invalid-response"]);
      expect(audit.events().map(reported)).toEqual([
        {
          type: "compatibility",
          messageType: 4,
          messageId: "1",
          action,
          mode: "audit",
          verdict: "accepted",
          rules: [{ profile: "test-profile", rule: "long", status: "would-apply", matches: 1 }],
        },
      ]);
    });

    it("is told of with each rule for it, the first of which applies", async () => {
      const other = { ...acceptLong("DataTransfer"), id: "other" };
      const x = open(
        version,
        role,
        internalsOf(version, {
          mode: "apply",
          profiles: [
            profile(version, [other], "none"),
            profile(version, [other, rule, { ...rule, id: "again" }], "two"),
            profile(version, [rule], "one"),
          ],
        }),
      );
      const outcome = x.outcome();
      await x.receive(frame());
      await expect(outcome).resolves.toMatchObject({ error: { kind: "remote" } });
      expect(x.events()[0]?.rules).toEqual([
        { profile: "two", rule: "long", status: "applied", matches: 1 },
        { profile: "two", rule: "again", status: "skipped", reason: "no-match" },
        { profile: "one", rule: "long", status: "skipped", reason: "no-match" },
      ]);
    });

    it("is not held to the budget: its rule does not walk the details", async () => {
      const x = open(version, role, offer("apply", rule));
      const outcome = x.outcome();
      const wide = { list: Array.from({ length: MAX_RULE_VALUES }, () => 0) };
      await x.receive([4, "1", "InternalError", long, wide]);
      await expect(outcome).resolves.toEqual({
        ok: false,
        error: { kind: "remote", code: "InternalError", description: long, details: wide },
      });
      expect(x.events()).toEqual([
        expect.objectContaining({
          messageType: 4,
          verdict: "accepted",
          rules: [{ profile: "test-profile", rule: "long", status: "applied", matches: 1 }],
        }),
      ]);
    });

    it.each<[string, readonly unknown[], (readonly object[])?]>([
      ["of 255 characters", frame("x".repeat(255))],
      ["of 255 UTF-16 code units", frame("\u{1F50C}".repeat(127) + "x")],
      ["with a list of details", [4, "1", "InternalError", long, [details]]],
      ["with null details", [4, "1", "InternalError", long, null]],
      ["with a code that is no string", frame(long, 1)],
      ["that is a list", frame(Array.from(long))],
      ["that is no string", frame(256)],
      ["without details", [4, "1", "InternalError", long]],
      ["with one element more", [...frame(), {}]],
      ["of no CALL", [4, "other", "InternalError", long, {}]],
      ["with an unreadable id", [4, 1, "InternalError", long, {}]],
      ["in a CALLRESULTERROR", [5, "1", "InternalError", long, {}]],
      ["of an action without the rule", frame(), [acceptLong("DataTransfer")]],
      [
        "of an action with payload rules only",
        frame(),
        [rulesOf("incoming-response", action).rename("/a", "b")],
      ],
    ])("is as in strict %s", async (_label, given, rules = [rule]) => {
      for (const mode of running) {
        const [strict, x] = pair(mode, ...rules);
        const ends: unknown[] = [];
        for (const of of [strict, x]) {
          const operation = of.submit();
          void operation.outcome.then((outcome) => ends.push(outcome));
          await of.receive(given);
          ends.push(operation.state);
        }
        expect(ends.slice(ends.length / 2)).toEqual(ends.slice(0, ends.length / 2));
        expect(x.written).toEqual(strict.written);
        expect(x.all.map(reported)).toEqual(strict.all.map(reported));
      }
    });

    it.each(running)("is as in strict when late or duplicate, in %s", async (mode) => {
      const [strict, x] = pair(mode, rule);
      for (const of of [strict, x]) {
        const operation = of.submit();
        await of.receive();
        operation.cancel();
        await of.receive(frame(), frame());
      }
      expect(x.written).toEqual(strict.written);
      expect(x.all.map(reported)).toEqual(strict.all.map(reported));
      const refused = {
        type: "refused-frame",
        reason: "invalid-error",
        messageType: 4,
        messageId: "1",
      };
      expect(x.faults()).toEqual([
        expect.objectContaining({ type: "unanswered-call", reason: "canceled" }),
        refused,
        late(action, "late", 4),
        refused,
        late(action, "duplicate", 4),
      ]);
    });

    it("has a rule that no CALLRESULT runs", async () => {
      const [strict, x] = pair("apply", rule);
      for (const of of [strict, x]) {
        of.submit();
        await of.receive([3, "1", received]);
      }
      expect(x.written).toEqual(strict.written);
      expect(x.all.map(reported)).toEqual(strict.all.map(reported));
    });
  },
);

it.each(roles)("a long description has no limit on 1.6, to a %s", async (role) => {
  const { rule, offer } = renamed("1.6", role);
  const x = open("1.6", role, offer("apply", rule));
  const outcome = x.outcome();
  const description = "x".repeat(1000);
  await x.receive([4, "1", "InternalError", description, {}]);
  await expect(outcome).resolves.toMatchObject({ error: { kind: "remote", description } });
  expect(x.faults()).toEqual([]);
});
