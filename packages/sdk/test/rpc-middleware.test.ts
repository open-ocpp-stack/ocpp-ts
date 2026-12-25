import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createInFlight } from "../src/rpc/in-flight.js";
import { compose } from "../src/rpc/middleware.js";
import { isCallError, callError } from "../src/rpc/call-error.js";
import type { CallError } from "../src/rpc/call-error.js";
import { createVirtualTime } from "../src/testing/index.js";

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

const unhandled: unknown[] = [];
const probe = (reason: unknown) => void unhandled.push(reason);
beforeEach(() => void process.on("unhandledRejection", probe));
afterEach(async () => {
  await turn();
  await turn();
  process.off("unhandledRejection", probe);
  expect(unhandled.splice(0)).toEqual([]);
});

type Outcome = { readonly kind: "response"; readonly payload: object } | CallError;
type Next = () => Promise<Outcome>;
type Layer = (context: string, next: Next) => unknown;

const response = (payload: object): Outcome => ({ kind: "response", payload });
const refusal = callError("InternalError");
const pass: Layer = (_, next) => next();
const never = () => new Promise<never>(() => {});
const failing = (): never => {
  throw new Error("layer");
};

/** A message in flight, and what becomes of it. */
function open(
  layers: readonly Layer[],
  innermost: () => unknown = () => response({ by: "inner" }),
) {
  const time = createVirtualTime();
  const reports: string[] = [];
  const checked: unknown[] = [];
  const admission = createInFlight({
    scheduler: time.scheduler,
    maxInFlight: 1,
    maxOverdue: 1,
    deadlineMs: 1000,
  }).admit({ expired: () => {} });
  if (admission.kind !== "admitted") throw new Error("Not admitted");
  const { entry } = admission;
  const run = () =>
    compose<string, Outcome>(layers, {
      context: "context",
      active: () => entry.active,
      innermost: innermost as () => Outcome,
      check(outcome) {
        checked.push(outcome);
        if (isCallError(outcome)) return outcome;
        const { kind, payload } = outcome as { kind: unknown; payload: unknown };
        if (kind !== "response" || typeof payload !== "object") return undefined;
        // As its receiver reads it.
        return Object.freeze({ kind, payload: JSON.parse(JSON.stringify(payload)) as object });
      },
      refusal,
      report: (reason) => void reports.push(reason),
    });
  return { time, reports, checked, entry, run };
}

/** Whether `outcome` has ended by now. */
async function hasEnded(outcome: Promise<unknown>): Promise<boolean> {
  let ended = false;
  void outcome.then(() => {
    ended = true;
  });
  await turn();
  return ended;
}

describe("composition without middleware", () => {
  it("runs the innermost step at once and gives its outcome as it is", async () => {
    const outcome = response({ by: "handler" });
    let runs = 0;
    const { run, checked, reports } = open([], () => {
      runs++;
      return outcome;
    });
    const result = run();
    expect(runs).toBe(1);
    expect(await result).toBe(outcome);
    expect(checked).toEqual([]);
    expect(reports).toEqual([]);
  });

  it("isolates what the innermost step throws", async () => {
    for (const inner of [failing, () => Promise.reject(new Error("handler"))]) {
      const { run, reports } = open([], inner);
      expect(await run()).toBe(refusal);
      expect(reports).toEqual(["exception"]);
    }
  });
});

describe("order of the layers", () => {
  it("runs the first one outermost, all of them at once, and ends in reverse", async () => {
    const trace: string[] = [];
    const layer =
      (name: string): Layer =>
      async (context, next) => {
        trace.push(`${name} ${context}`);
        const outcome = await next();
        trace.push(`${name} ended`);
        return outcome;
      };
    const { run } = open([layer("a"), layer("b")], () => {
      trace.push("inner");
      return response({});
    });
    const result = run();
    expect(trace).toEqual(["a context", "b context", "inner"]);
    expect(await result).toEqual(response({}));
    expect(trace.slice(3)).toEqual(["b ended", "a ended"]);
  });

  it("runs nothing inside a layer that does not call next", async () => {
    let runs = 0;
    const refused = callError("SecurityError");
    const { run, reports } = open([pass, async () => refused, () => runs++], () => runs++);
    expect(await run()).toBe(refused);
    expect(runs).toBe(0);
    expect(reports).toEqual([]);
  });
});

describe("outcome of a layer", () => {
  it("is checked before the layer outside sees it, and not again when it is passed on", async () => {
    const payload = { by: "handler" };
    const seen: Outcome[] = [];
    const look: Layer = async (_, next) => {
      const outcome = await next();
      seen.push(outcome);
      return outcome;
    };
    const { run, checked } = open([look, look], () => response(payload));
    const outcome = await run();
    expect(checked).toEqual([response(payload)]);
    expect(seen).toEqual([outcome, outcome]);
    expect(seen[0]).toBe(outcome);
    expect(seen[1]).toBe(outcome);
    expect((outcome as { payload: object }).payload).not.toBe(payload);
  });

  it("is checked when it is another one, a copy included", async () => {
    const replaced = response({ by: "layer" });
    const { run, checked } = open([
      async (_, next) => ({ ...(await next()) }),
      async (_, next) => {
        await next();
        return replaced;
      },
    ]);
    expect(await run()).toEqual(replaced);
    expect(checked).toHaveLength(3);
    expect(checked[1]).toBe(replaced);
    expect(checked[2]).not.toBe(replaced);
  });

  it("is checked when it was kept from another message", async () => {
    let kept: Outcome | undefined;
    const keep: Layer = async (_, next) => {
      const given = await next();
      return (kept ??= given);
    };
    await open([keep]).run();
    const second = open([keep], () => response({ by: "second" }));
    expect(await second.run()).toEqual(response({ by: "inner" }));
    expect(second.checked).toEqual([response({ by: "second" }), kept]);
  });

  it("is refused when it is none", async () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const forged = { kind: "call-error", code: "SecurityError", description: "", details: {} };
    for (const outcome of [undefined, null, "text", {}, forged, proxy, { kind: "none" }]) {
      const swallowed: Outcome[] = [];
      const { run, reports } = open([
        async (_, next) => {
          swallowed.push(await next());
          return swallowed[0];
        },
        () => outcome,
      ]);
      expect(await run()).toBe(refusal);
      expect(swallowed).toEqual([refusal]);
      expect(reports).toEqual(["middleware"]);
    }
  });

  it("is refused when the innermost one is invalid", async () => {
    const { run, reports } = open([pass], () => undefined);
    expect(await run()).toBe(refusal);
    expect(reports).toEqual(["response"]);
  });

  it("is refused when a layer swallows it", async () => {
    const { run, reports } = open([
      async (_, next) => {
        await next();
      },
    ]);
    expect(await run()).toBe(refusal);
    expect(reports).toEqual(["middleware"]);
  });

  it("may replace the refusal of a step inside, which was reported", async () => {
    const recovered = callError("GenericError");
    const { run, reports } = open(
      [async (_, next) => ((await next()) === refusal ? recovered : undefined)],
      failing,
    );
    expect(await run()).toBe(recovered);
    expect(reports).toEqual(["exception"]);
  });
});

describe("layer that throws", () => {
  // A Proxy keeps the `then` key out of an object literal (unicorn/no-thenable).
  const thenable = new Proxy({}, { get: (_, key) => (key === "then" ? failing : undefined) });
  const faults: Record<string, Layer> = {
    "before its promise": failing,
    "in its promise": async () => failing(),
    "in the then of what it returns": () => thenable,
    "after next": async (_, next) => {
      await next();
      failing();
    },
  };
  for (const [name, fault] of Object.entries(faults)) {
    it(`${name} is isolated and reported once`, async () => {
      const seen: Outcome[] = [];
      const { run, reports } = open([
        async (_, next) => {
          seen.push(await next());
          return seen[0];
        },
        fault,
      ]);
      expect(await run()).toBe(refusal);
      expect(seen).toEqual([refusal]);
      expect(reports).toEqual(["middleware"]);
    });
  }

  it("reports a throw inside, and then its own, each once", async () => {
    const rethrow: Layer = async (_, next) => {
      await next();
      failing();
    };
    const { run, reports } = open([rethrow, pass], failing);
    expect(await run()).toBe(refusal);
    expect(reports).toEqual(["exception", "middleware"]);
  });
});

describe("next", () => {
  /** Calls next once more, and tells what it throws. */
  const again = (next: Next): unknown => {
    try {
      return next();
    } catch (error) {
      return error;
    }
  };

  it("throws at once when it is called again, awaited or not", async () => {
    let runs = 0;
    const inner = () => {
      runs++;
      return response({});
    };
    const errors: unknown[] = [];
    const caught = open(
      [
        async (_, next) => {
          const first = next();
          errors.push(again(next));
          const outcome = await first;
          errors.push(again(next));
          return outcome;
        },
      ],
      inner,
    );
    expect(await caught.run()).toEqual(response({}));
    expect(caught.reports).toEqual([]);
    expect(errors).toEqual([expect.any(TypeError), expect.any(TypeError)]);
    const uncaught = open(
      [
        async (_, next) => {
          void next();
          return next();
        },
      ],
      inner,
    );
    expect(await uncaught.run()).toBe(refusal);
    expect(uncaught.reports).toEqual(["middleware"]);
    expect(runs).toBe(2);
  });

  it("throws when a step inside calls it", async () => {
    const errors: unknown[] = [];
    let outer: Next | undefined;
    const { run } = open([
      (_, next) => {
        outer = next;
        return next();
      },
      (_, next) => {
        errors.push(outer && again(outer));
        return next();
      },
    ]);
    expect(await run()).toEqual(response({ by: "inner" }));
    expect(errors).toEqual([expect.any(TypeError)]);
  });

  it("throws once its layer has ended", async () => {
    let late: Next | undefined;
    let runs = 0;
    const { run } = open(
      [
        async (_, next) => {
          late = next;
          return response({ by: "layer" });
        },
      ],
      () => runs++,
    );
    expect(await run()).toEqual(response({ by: "layer" }));
    expect(late && again(late)).toBeInstanceOf(TypeError);
    expect(runs).toBe(0);
  });

  it("holds its layer until what it runs ends, awaited or not", async () => {
    for (const end of [() => response({ by: "layer" }), failing]) {
      let finish: (outcome: Outcome) => void = () => {};
      const { run, reports } = open(
        [
          async (_, next) => {
            void next();
            return end();
          },
        ],
        () =>
          new Promise<Outcome>((resolve) => {
            finish = resolve;
          }),
      );
      const result = run();
      expect(await hasEnded(result)).toBe(false);
      expect(reports).toEqual([]);
      finish(response({ by: "handler" }));
      expect(await result).toEqual(end === failing ? refusal : response({ by: "layer" }));
    }
  });

  it("gives a promise whose faults stay in the layer", async () => {
    const { run, reports } = open([
      async (_, next) => {
        void Object.defineProperty(next(), "constructor", { get: failing });
        return response({ by: "layer" });
      },
    ]);
    expect(await run()).toEqual(response({ by: "layer" }));
    expect(reports).toEqual([]);
  });
});

describe("message that is no longer in flight", () => {
  it("runs nothing more: a late next gives the refusal", async () => {
    let runs = 0;
    const seen: Outcome[] = [];
    let wake: () => void = () => {};
    const { run, time, reports, checked } = open(
      [
        async (_, next) => {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          seen.push(await next());
          return response({ by: "layer" });
        },
        pass,
      ],
      () => runs++,
    );
    const result = run();
    await time.advance(1000);
    wake();
    expect(await result).toBe(refusal);
    expect(seen).toEqual([refusal]);
    expect(runs).toBe(0);
    expect(checked).toEqual([]);
    expect(reports).toEqual([]);
  });

  it("reports and checks nothing of what ends late", async () => {
    for (const layers of [[], [pass], [pass, failing as Layer], [async () => undefined]]) {
      let wake: () => void = () => {};
      const woken = new Promise<void>((resolve) => {
        wake = resolve;
      });
      const late = layers.map<Layer>((layer) => async (context, next) => {
        const outcome = layer === pass ? next() : undefined;
        await woken;
        return outcome ?? layer(context, next);
      });
      const { run, time, reports, checked } = open(late, () => woken.then(failing));
      const result = run();
      await time.advance(1000);
      wake();
      expect(await result).toBe(refusal);
      expect(checked).toEqual([]);
      expect(reports).toEqual([]);
    }
  });

  it("is ended by its deadline when a layer never ends", async () => {
    const { run, time, entry } = open([pass, never]);
    const result = run();
    await time.advance(1000);
    expect(await hasEnded(result)).toBe(false);
    expect([entry.active, entry.signal.aborted]).toEqual([false, true]);
  });
});

describe("concurrent messages", () => {
  it("are independent of each other", async () => {
    const waiting: (() => void)[] = [];
    const layers: readonly Layer[] = [
      async (_, next) => {
        const outcome = next();
        await new Promise<void>((resolve) => void waiting.push(resolve));
        return outcome;
      },
    ];
    const first = open(layers, () => response({ by: "first" }));
    const second = open(layers, failing);
    const results = [first.run(), second.run()] as const;
    await turn();
    waiting[1]?.();
    expect(await results[1]).toBe(refusal);
    expect(await hasEnded(results[0])).toBe(false);
    waiting[0]?.();
    expect(await results[0]).toEqual(response({ by: "first" }));
    expect([first.reports, second.reports]).toEqual([[], ["exception"]]);
  });
});
