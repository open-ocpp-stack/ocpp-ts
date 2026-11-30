// Compiled by `check`, not run. A stream of the events of an endpoint.
import { createCsms, createStation, defineOffer, events } from "../src/index.js";
import type {
  EndpointEvent,
  EventStream,
  EventStreamOptions,
  NegotiatedSession,
} from "../src/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type Read<S> = S extends EventStream<infer E> ? E : never;

const offer = defineOffer({ version: "1.6", binding: "json", schemas: schemas16 });
const station = createStation({ offers: [offer] });
const csms = createCsms({ offers: [offer] });
declare const session: NegotiatedSession;

const all = events(station, { buffer: 16 });
const opened = events(csms, { buffer: 16, types: ["session-opened", "frame"] });

export type Every = Expect<Equal<Read<typeof all>, EndpointEvent>>;
export type Narrowed = Expect<
  Equal<Read<typeof opened>, Extract<EndpointEvent, { type: "session-opened" | "frame" }>>
>;
export type Iterable = Expect<
  Equal<typeof all extends AsyncIterable<EndpointEvent> ? true : false, true>
>;
export type Buffer = Expect<Equal<EventStreamOptions<"frame">["buffer"], number>>;
export type BufferBytes = Expect<
  Equal<EventStreamOptions<"frame">["bufferBytes"], number | undefined>
>;
const budgeted = events(station, { buffer: 16, bufferBytes: 4096 });
void budgeted;

export async function read(): Promise<void> {
  for await (const event of opened) {
    const type: "session-opened" | "frame" = event.type;
    const connectionId: string = event.connectionId;
    void [type, connectionId];
  }
  const count: number = all.dropped;
  void count;
  // @ts-expect-error The dropped count is read-only.
  all.dropped = 0;
  const ended: IteratorReturnResult<undefined> = await all.return();
  void ended;
}

// @ts-expect-error The buffer is required: a stream is always bounded.
events(station, {});
// @ts-expect-error The buffer is a number.
events(station, { buffer: "16" });
// @ts-expect-error The byte budget is a number.
events(station, { buffer: 16, bufferBytes: "4096" });
// @ts-expect-error The byte budget does not replace the buffer, which is required.
events(station, { bufferBytes: 4096 });
// @ts-expect-error An endpoint has no such event.
events(station, { buffer: 1, types: ["connection-lost"] });
// @ts-expect-error A session has no stream: it would never end.
events(session, { buffer: 1 });
// @ts-expect-error At least one type: no event has none.
events(station, { buffer: 1, types: [] });
// @ts-expect-error The options are required.
events(station);
// @ts-expect-error An offer is neither a session nor an endpoint.
events(offer, { buffer: 1 });
