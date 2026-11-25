// What runs around the handler of a received CALL or SEND.

type Layer<Context, Outcome> = (context: Context, next: () => Promise<Outcome>) => unknown;

interface Steps<Context, Outcome> {
  readonly context: Context;
  /** Whether the message is still in flight. */
  readonly active: () => boolean;
  /** Runs the handler. */
  readonly innermost: () => Outcome | Promise<Outcome>;
  /**
   * The outcome of a step as the layer outside sees it: frozen, for it is
   * accepted unchecked from there on. `undefined` or a throw refuses it.
   */
  readonly check: (outcome: unknown) => Outcome | undefined;
  /** The outcome of a step that throws or is refused. */
  readonly refusal: Outcome;
  /**
   * Called once for each step that throws or is refused, while the message is
   * in flight: for the innermost one `exception` or `response`, else `middleware`.
   */
  readonly report: (reason: "exception" | "response" | "middleware") => void;
}

/**
 * Runs the layers around the innermost step, the first one outermost, and each
 * at once. A layer ends once the step it runs by `next` has ended too.
 *
 * Never rejects. The outcome is checked, except without layers: the outcome of
 * the innermost step is then given as it is.
 */
export function compose<Context, Outcome>(
  layers: readonly Layer<Context, Outcome>[],
  steps: Steps<Context, Outcome>,
): Promise<Outcome> {
  const { context, active, innermost, check, refusal, report } = steps;

  function refuse(reason: Parameters<typeof report>[0]): Outcome {
    if (active()) report(reason);
    return refusal;
  }

  function accept(outcome: unknown, reason: "response" | "middleware"): Outcome {
    if (!active()) return refusal;
    try {
      const checked = check(outcome);
      if (checked !== undefined) return checked;
    } catch {
      // An outcome that cannot be read is refused.
    }
    return refuse(reason);
  }

  async function runInnermost(): Promise<Outcome> {
    let outcome: Outcome;
    try {
      outcome = await innermost();
    } catch {
      return refuse("exception");
    }
    return layers.length === 0 ? outcome : accept(outcome, "response");
  }

  async function runLayer(layer: Layer<Context, Outcome>, inside: number): Promise<Outcome> {
    let called = false;
    let ended = false;
    let inner = undefined as Promise<Outcome> | undefined;
    const next = (): Promise<Outcome> => {
      // Not a rejection, which a layer that does not await it leaves unhandled.
      if (ended) throw new TypeError("next was called after its middleware had ended");
      if (called) throw new TypeError("next was called more than once");
      called = true;
      inner = active() ? run(inside) : Promise.resolve(refusal);
      // The layer gets a promise of its own: what it does to it is its affair.
      return inner.then((outcome) => outcome);
    };
    let outcome: unknown;
    let failed = false;
    try {
      outcome = await layer(context, next);
    } catch {
      failed = true;
    }
    ended = true;
    const given = await inner;
    if (failed) return refuse("middleware");
    return given !== undefined && outcome === given ? given : accept(outcome, "middleware");
  }

  function run(index: number): Promise<Outcome> {
    const layer = layers[index];
    return layer ? runLayer(layer, index + 1) : runInnermost();
  }

  return run(0);
}
