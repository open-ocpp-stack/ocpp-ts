// The events of an endpoint as an `AsyncIterable` with a bounded buffer
// (ADR 0016).
import { expect } from "../validation/extensions.js";
import { isObject } from "../wire/frames.js";
import type { Role } from "../model/index.js";
import { endpointEventsOf } from "./endpoint.js";
import type { Endpoint, Offers } from "./endpoint.js";
import type { EndpointEvent } from "./events.js";

/** The options of {@link events}. */
export interface EventStreamOptions<T extends string> {
  /**
   * How many events the stream keeps for its reader, a safe integer from 1. Once
   * it holds that many, it drops each new one, and counts it in `dropped`.
   */
  readonly buffer: number;
  /** The types of the events to keep, at least one. Every type when absent. */
  readonly types?: readonly [T, ...T[]];
}

/**
 * Events as an `AsyncIterable`, which is its own iterator: one reader. It never
 * ends by itself, only by `return()`, which `break` calls in a `for await`:
 * the close of an endpoint does not end it yet (#27).
 */
export interface EventStream<E> extends AsyncIterable<E> {
  /** How many events the stream dropped because its buffer was full. */
  readonly dropped: number;
  /** The oldest event kept, or the next one to come. Done once the stream has ended. */
  next(): Promise<IteratorResult<E, undefined>>;
  /** Stops listening, drops what it keeps, and ends every pending read. Idempotent. */
  return(): Promise<IteratorReturnResult<undefined>>;
  [Symbol.asyncIterator](): EventStream<E>;
}

/**
 * Streams the events of an endpoint from now on, as `onEvent(endpoint, …)` gets
 * them. It may be called before any connection.
 *
 * @throws RangeError when `buffer` is not a safe integer from 1, and TypeError
 * when the options are not of their types, `types` is empty or `endpoint` is not
 * an endpoint.
 */
export function events<T extends EndpointEvent["type"] = EndpointEvent["type"]>(
  endpoint: Endpoint<Role, Offers>,
  options: EventStreamOptions<T>,
): EventStream<Extract<EndpointEvent, { type: T }>>;
export function events(
  endpoint: Endpoint<Role, Offers>,
  options: EventStreamOptions<string>,
): EventStream<EndpointEvent> {
  expect(isObject(options), "The options of an event stream must be an object");
  const { buffer, types } = options;
  if (!Number.isSafeInteger(buffer) || buffer < 1) {
    throw new RangeError("The buffer of an event stream must be a safe integer from 1");
  }
  // No list of known types: a stream of a type no event has is the caller's.
  expect(
    types === undefined ||
      (Array.isArray(types) &&
        types.length > 0 &&
        types.every((type: unknown) => typeof type === "string")),
    "The types of an event stream must be a non-empty array of strings",
  );
  const bus = endpointEventsOf(endpoint);
  expect(
    bus !== undefined,
    "An event stream needs an endpoint that createStation or createCsms created",
  );
  const wanted = types === undefined ? undefined : new Set<string>(types);
  const done: IteratorReturnResult<undefined> = Object.freeze({ done: true, value: undefined });
  const kept: EndpointEvent[] = [];
  const readers: ((result: IteratorResult<EndpointEvent, undefined>) => void)[] = [];
  let dropped = 0;
  let ended = false;

  const stop = bus.on((event) => {
    // A listener removed while an event is told still gets that one.
    if (ended || (wanted !== undefined && !wanted.has(event.type))) return;
    const reader = readers.shift();
    if (reader !== undefined) reader({ done: false, value: event });
    // The newest is dropped: what was kept is never taken back.
    else if (kept.length < buffer) kept.push(event);
    else dropped += 1;
  });

  const stream: EventStream<EndpointEvent> = Object.freeze({
    get dropped() {
      return dropped;
    },
    next(): Promise<IteratorResult<EndpointEvent, undefined>> {
      const event = kept.shift();
      if (event !== undefined) return Promise.resolve({ done: false, value: event });
      if (ended) return Promise.resolve(done);
      return new Promise<IteratorResult<EndpointEvent, undefined>>((resolve) => {
        readers.push(resolve);
      });
    },
    return() {
      if (!ended) {
        ended = true;
        stop();
        kept.length = 0;
        for (const reader of readers.splice(0)) reader(done);
      }
      return Promise.resolve(done);
    },
    [Symbol.asyncIterator]: () => stream,
  });
  return stream;
}
