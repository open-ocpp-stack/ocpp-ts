// The state machines of the WebSocket transport (ADR 0016): a frozen table of
// the transitions each state allows, and a state that moves only along it.

/** The states each state may move to. */
export type Transitions<S extends string> = { readonly [K in S]: readonly S[] };

/** Freezes `table` and each of its lists. */
export function transitions<S extends string>(table: { readonly [K in S]: readonly S[] }) {
  for (const targets of Object.values<readonly S[]>(table)) Object.freeze(targets);
  return Object.freeze(table) as Transitions<S>;
}

/** A state that moves only along its table. */
export interface StateMachine<S extends string> {
  readonly state: S;
  /** @throws Error when the table has no transition from the state to `next`. */
  to(next: S): void;
}

/** A machine of `table` in `initial`. */
export function stateMachine<S extends string>(table: Transitions<S>, initial: S): StateMachine<S> {
  let state = initial;
  return Object.freeze({
    get state() {
      return state;
    },
    to(next: S) {
      if (!table[state].includes(next)) {
        throw new Error(`No transition from ${state} to ${next}`);
      }
      state = next;
    },
  });
}
