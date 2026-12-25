import { describe, expect, it } from "vite-plus/test";
import { defineOffer, callError } from "../src/index.js";
import type { HandlerContext, InboundOutcome, Middleware } from "../src/index.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { defineDataTransfer } from "../src/validation/index.js";
import { schemas as schemas21 } from "../src/validation/v21.js";
import {
  error,
  fault,
  invalid as refused,
  openHandlers,
  sides,
  stream,
  streamed,
} from "./handler-peer.js";
import { deferred, watchRejections } from "./rpc-integration-pair.js";

watchRejections();

const pass: Middleware = (_, next) => next();
const secret = "the secret of the middleware";
type Layer = (context: HandlerContext, next: () => Promise<InboundOutcome>) => unknown;

describe.each(sides)("middleware on %s at a %s", (version, role) => {
  const open = (...middleware: readonly Layer[]) => openHandlers(version, role, { middleware });

  it("runs in order around the handler, with the context of the handler", async () => {
    const order: unknown[] = [];
    const contexts: unknown[] = [];
    const layer = (name: string): Layer => {
      return async (context, next) => {
        contexts.push(context);
        order.push(`${name} in`);
        const outcome = await next();
        order.push(`${name} out`);
        return outcome;
      };
    };
    const { give, frame, handle, time, written, response } = open(layer("a"), layer("b"));
    handle((_, context) => {
      contexts.push(context);
      order.push("handler");
      return response;
    });
    give(frame());
    expect(order).toEqual(["a in", "b in", "handler"]);
    await time.advance(0);
    expect(order.slice(3)).toEqual(["b out", "a out"]);
    expect(new Set(contexts).size).toBe(1);
    expect(written()).toEqual([[3, "a-1", response]]);
  });

  it("runs for no message that is refused before", async () => {
    let ran = 0;
    const { receive, frame, handle, action, raws } = open((_, next) => {
      ran += 1;
      return next();
    });
    handle(() => new Promise(() => {}));
    const other = role === "csms" ? "Reset" : "Heartbeat";
    for (const refused of [
      [2, "b-1", "Nothing", {}],
      [2, "b-2", other, {}],
      [2, "b-3", action, { wrong: 1 }],
      [2, "b-4", action, null],
      [2, "b-5", action, []],
      [3, "b-6", {}],
    ]) {
      await receive(refused);
    }
    expect(ran).toBe(0);
    await receive(frame());
    // A copy, then another CALL with its id.
    await receive(frame());
    expect([ran, raws.length]).toEqual([1, 5]);
    await receive([2, "a-1", "Nothing", {}]);
    expect([ran, raws.length]).toEqual([1, 6]);
  });

  it("answers before the handler, and for an action without one", async () => {
    const guard: Layer = async () => callError("SecurityError", "Not booted", { at: 1 });
    let handled = 0;
    const { receive, frame, handle, written, faults } = open(guard, pass);
    const answer = error("SecurityError", "a-1", "Not booted", { at: 1 });
    await receive(frame());
    handle(() => void handled++);
    await receive(frame());
    expect([written(), handled, faults]).toEqual([[answer, answer], 0, []]);
  });

  it("sees NotSupported for an action without handler, its removal included", async () => {
    const seen: unknown[] = [];
    const gate = deferred();
    let waits = false;
    const { receive, frame, handle, time, written, response } = open(async (_, next) => {
      if (waits) await gate.promise;
      const outcome = await next();
      seen.push(outcome);
      return outcome;
    });
    await receive(frame());
    waits = true;
    const remove = handle(() => response);
    await receive(frame("a-2"));
    remove();
    gate.resolve(undefined);
    await time.advance(0);
    expect(written()).toEqual([error("NotSupported"), error("NotSupported", "a-2")]);
    expect(seen).toMatchObject([1, 2].map(() => ({ kind: "call-error", code: "NotSupported" })));
  });

  it("sees frozen outcomes as they are written, and may answer others", async () => {
    const seen: InboundOutcome[] = [];
    let reads = 0;
    const { receive, frame, handle, written, response, faults } = open(
      async (_, next) => {
        const outcome = await next();
        seen.push(outcome);
        return outcome;
      },
      async (_, next) => {
        seen.push(await next());
        return callError("GenericError", "changed", { deep: { n: 1 } });
      },
    );
    handle(() => ({
      ...response,
      get [Object.keys(response)[0]!]() {
        reads += 1;
        return Object.values(response)[0];
      },
    }));
    await receive(frame());
    const [inner, outer] = seen as [InboundOutcome, InboundOutcome];
    expect(inner).toEqual({ kind: "response", payload: response });
    expect(outer).toMatchObject({ kind: "call-error", details: { deep: { n: 1 } } });
    if (inner.kind !== "response" || outer.kind !== "call-error") throw new Error("Unexpected");
    expect(
      [inner, inner.payload, outer, outer.details, outer.details["deep"]].map(Object.isFrozen),
    ).toEqual([true, true, true, true, true]);
    expect(written()).toEqual([error("GenericError", "a-1", "changed", { deep: { n: 1 } })]);
    expect([reads, faults]).toEqual([1, []]);
  });

  it("cannot change an outcome once it is checked", async () => {
    const { receive, frame, handle, written, response } = open(async (_, next) => {
      const outcome = await next();
      const { payload } = outcome as { payload: Record<string, unknown> };
      expect(() => Object.assign(payload, { secret })).toThrow(TypeError);
      expect(() => Object.assign(outcome, { payload: {} })).toThrow(TypeError);
      return outcome;
    });
    handle(() => response);
    await receive(frame());
    expect(written()).toEqual([[3, "a-1", response]]);
  });

  const valid = role === "csms" ? { currentTime: secret } : { status: secret };
  it.each<[string, Layer]>([
    ["nothing", async () => undefined],
    ["none", async () => ({ kind: "none" })],
    ["a payload alone", async () => valid],
    ["an invalid response", async () => ({ kind: "response", payload: { wrong: secret } })],
    ["an array", async () => ({ kind: "response", payload: [] })],
    ["a forged call error", async () => ({ ...callError("SecurityError", secret) })],
    ["a call error that is not encodable", async () => callError("SecurityError", 1 as never)],
    [
      "an exception",
      async () => {
        throw new Error(secret);
      },
    ],
    [
      "two calls of next",
      async (_, next) => {
        await next();
        return next();
      },
    ],
    [
      "an outcome that cannot be read",
      async () => ({
        get kind() {
          throw new Error(secret);
        },
      }),
    ],
  ])("gets the CALL InternalError with %s", async (what, layer) => {
    const { receive, frame, handle, written, raws, response, faults, action } = open(layer);
    handle(() => response);
    await receive(frame());
    expect(written()).toEqual([error("InternalError")]);
    expect(raws.join()).not.toContain(secret);
    const expected = what === "an invalid response" ? refused : fault;
    expect(faults).toEqual([expected("middleware", action)]);
    expect(JSON.stringify(faults)).not.toContain(secret);
  });

  it("is checked afresh with an outcome of another message", async () => {
    const kept: InboundOutcome[] = [];
    const { receive, frame, handle, written, response } = open(async (_, next) => {
      const outcome = await next();
      kept.push(outcome);
      return kept[0];
    });
    handle(() => response);
    await receive(frame());
    await receive(frame("a-2"));
    expect(written()).toEqual([
      [3, "a-1", response],
      [3, "a-2", response],
    ]);
  });

  it.each<[string, string, (response: object) => unknown]>([
    [
      "throws",
      "exception",
      () => {
        throw new Error(secret);
      },
    ],
    ["gives an invalid response", "response", () => ({ wrong: secret })],
    ["gives a forged call error", "response", () => ({ ...callError("SecurityError") })],
  ])("sees InternalError when the handler %s, and may replace it", async (_, reason, handler) => {
    const expected = reason === "response" ? refused : fault;
    let replaced = false;
    const seen: InboundOutcome[] = [];
    const { receive, frame, handle, written, raws, response, faults, action } = open(
      async (_, next) => {
        const outcome = await next();
        seen.push(outcome);
        return replaced ? { kind: "response", payload: response } : outcome;
      },
    );
    handle(() => handler(response));
    await receive(frame());
    replaced = true;
    await receive(frame());
    expect(written()).toEqual([error("InternalError"), [3, "a-1", response]]);
    expect(raws.join()).not.toContain(secret);
    expect(faults).toEqual([expected(reason, action), expected(reason, action)]);
    const [first] = seen;
    if (first?.kind !== "call-error") throw new Error("Unexpected");
    expect([first.code, first.description, first.details]).toEqual(["InternalError", "", {}]);
    expect(Object.isFrozen(first.details)).toBe(true);
  });

  it("is under the deadline with the handler, and ends with nothing after it", async () => {
    const gate = deferred();
    const outcomes: unknown[] = [];
    let handled = 0;
    const { receive, frame, handle, time, written, faults, action } = open(async (_, next) => {
      await gate.promise;
      outcomes.push(await next());
      return callError("SecurityError");
    });
    handle(() => void handled++);
    await receive(frame());
    await time.advance(30_000);
    gate.resolve(undefined);
    await time.advance(0);
    expect(written()).toEqual([error("InternalError")]);
    expect(outcomes).toMatchObject([{ kind: "call-error", code: "InternalError" }]);
    expect([handled, faults]).toEqual([0, [fault("deadline", action)]]);
  });

  it("holds the id until the handler has ended", async () => {
    const run = deferred();
    const { receive, frame, handle, time, written, response } = open((_, next) => {
      void next();
      return callError("SecurityError");
    });
    handle(() => run.promise);
    await receive(frame());
    await receive([2, "a-1", "Nothing", {}]);
    expect(written()).toEqual([error("GenericError")]);
    run.resolve(response);
    await time.advance(0);
    expect(written().slice(1)).toEqual([error("SecurityError")]);
  });
});

it.each<[string, Layer, readonly object[], unknown]>([
  ["its own outcome", pass, [], { kind: "none" }],
  ["a call error", async () => callError("SecurityError"), [], { code: "SecurityError" }],
  ["a response", async () => ({ kind: "response", payload: {} }), [], { kind: "none" }],
  ["nothing", async () => undefined, [], { kind: "none" }],
  [
    "an exception",
    async () => {
      throw new Error(secret);
    },
    [fault("middleware", stream, "s-1")],
    { code: "InternalError" },
  ],
])("a SEND is not answered when middleware gives %s", async (_, layer, expected, outer) => {
  const seen: unknown[] = [];
  const observe: Layer = async (_, next) => {
    seen.push(await next());
  };
  const { handleSend, receive, raws, faults } = openHandlers("2.1", "csms", {
    middleware: [observe, layer],
  });
  let handled = 0;
  handleSend(() => void handled++);
  await receive([6, "s-1", stream, streamed]);
  expect([raws, faults]).toEqual([[], expected]);
  expect(seen).toMatchObject([outer]);
  expect(handled).toBe(layer === pass ? 1 : 0);
});

it("a SEND without handler, or whose handler throws, is not handled", async () => {
  const seen: unknown[] = [];
  const { handleSend, receive, raws, faults } = openHandlers("2.1", "csms", {
    middleware: [
      async (_: never, next) => {
        seen.push(await next());
      },
    ],
  });
  await receive([6, "s-1", stream, streamed]);
  handleSend(() => {
    throw new Error(secret);
  });
  await receive([6, "s-2", stream, streamed]);
  expect(seen).toMatchObject([{ code: "NotSupported" }, { code: "InternalError" }]);
  expect([raws, faults]).toEqual([[], [fault("exception", stream, "s-2")]]);
});

it("checks the response of middleware with its DataTransfer request", async () => {
  const { receive, handle, written } = openHandlers("2.1", "station", {
    middleware: [async () => ({ kind: "response", payload: { status: "Accepted", data: "x" } })],
  });
  handle(() => ({ status: "Rejected" }), "DataTransfer");
  await receive([2, "a-1", "DataTransfer", { vendorId: "Example" }]);
  expect(written()).toEqual([[3, "a-1", { status: "Accepted", data: "x" }]]);
});

describe("a DataTransfer response under middleware", () => {
  const data = (value: string) => ({
    $schema: "http://json-schema.org/draft-06/schema#",
    type: "string",
    enum: [value],
  });
  const offer = offerInternals(
    defineOffer({
      version: "2.1",
      binding: "json",
      schemas: schemas21,
      extensions: {
        dataTransfer: [
          defineDataTransfer({ vendorId: "A", response: data("a") }),
          defineDataTransfer({ vendorId: "A", messageId: "m", response: data("a-m") }),
          defineDataTransfer({ vendorId: "B", messageId: "m", response: data("b-m") }),
        ],
      },
    }),
  ) as never;

  it.each<[string, object, object, string, string]>([
    ["vendorId", { vendorId: "A", messageId: "m" }, { vendorId: "B" }, "a-m", "b-m"],
    ["messageId", { vendorId: "A" }, { messageId: "m" }, "a", "a-m"],
  ])(
    "is checked with the %s that was received, whatever the handler does to it",
    async (_, request, change, valid, invalid) => {
      const { receive, handle, written, faults } = openHandlers("2.1", "station", {
        offer,
        middleware: [pass],
      });
      const status = "Accepted";
      const answers = [valid, invalid];
      handle((received: object) => {
        Object.assign(received, change);
        return { status, data: answers.shift() };
      }, "DataTransfer");
      await receive([2, "a-1", "DataTransfer", request]);
      await receive([2, "a-2", "DataTransfer", request]);
      expect(written()).toEqual([
        [3, "a-1", { status, data: valid }],
        error("InternalError", "a-2"),
      ]);
      expect(faults).toEqual([refused("response", "DataTransfer", "a-2")]);
    },
  );
});

describe("the outcomes that sessions share", () => {
  const observed = async (handler: () => unknown) => {
    const seen: InboundOutcome[] = [];
    const { handleSend, receive } = openHandlers("2.1", "csms", {
      middleware: [
        async (_: never, next) => {
          seen.push(await next());
        },
      ],
    });
    handleSend(handler);
    await receive([6, "s-1", stream, streamed]);
    return seen[0]!;
  };

  it("are frozen: a SEND that was handled", async () => {
    const [first, second] = [await observed(() => {}), await observed(() => {})];
    expect(first).toEqual({ kind: "none" });
    expect(second).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
  });

  it("are frozen: the refusal, with its details", async () => {
    const fail = () => {
      throw new Error(secret);
    };
    const [first, second] = [await observed(fail), await observed(fail)];
    if (first.kind !== "call-error") throw new Error("Unexpected");
    expect(second).toBe(first);
    expect([first, first.details].map(Object.isFrozen)).toEqual([true, true]);
  });
});
