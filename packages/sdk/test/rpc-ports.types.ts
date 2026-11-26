import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import type { VirtualTime } from "../src/testing/index.js";
import type {
  Clock,
  IdGenerator,
  Scheduler,
  Transport,
  TransportListener,
} from "../src/rpc/index.js";
import { NotTransmittedError as RootNotTransmittedError } from "../src/index.js";
import type { Clock as RootClock } from "../src/index.js";
import { NotTransmittedError } from "../src/rpc/index.js";

// What an application writes against the ports.
const clock: Clock = { now: () => 0, date: () => new Date(0) };
const scheduler: Scheduler = { schedule: () => () => {} };
const ids: IdGenerator = { next: () => "1" };
const listener: TransportListener = { message: () => {}, closed: () => {} };
const transport: Transport = {
  write: async () => {},
  subscribe: (receiver) => {
    receiver.message("[]");
    receiver.closed();
    receiver.closed(new Error("gone"));
  },
  close: () => {},
};
transport.subscribe(listener);
const rootClock: RootClock = clock;
// A transport that proves that a text did not leave.
const proof = new NotTransmittedError("The link is down", { cause: new Error("cut") });
const proofError: Error = proof;
const proofName: "NotTransmittedError" = proof.name;
const rootProof: NotTransmittedError = new RootNotTransmittedError();
const refusing: Transport = { ...transport, write: () => Promise.reject(proof) };

const time: VirtualTime = createVirtualTime();
const virtualClock: Clock = time.clock;
const virtualScheduler: Scheduler = time.scheduler;
const advanced: Promise<void> = time.advance(10);
const pending: number = time.pending;
createVirtualTime({});
createVirtualTime({ start: new Date(0) });
const seeded: IdGenerator = createSeededIds(23);

// @ts-expect-error a clock also gives the wall-clock date
const noDate: Clock = { now: () => 0 };
// @ts-expect-error the monotonic time is a number of milliseconds
const dateNow: Clock = { now: () => new Date(0), date: () => new Date(0) };
// @ts-expect-error schedule returns a cancel function
const noCancel: Scheduler = { schedule: () => {} };
// @ts-expect-error an id is a string
const numericIds: IdGenerator = { next: () => 1 };
// @ts-expect-error write reports the hand-over through a promise
const syncWrite: Transport = { ...transport, write: () => {} };
// @ts-expect-error a listener is told of the end of the connection
const deafListener: TransportListener = { message: () => {} };
// @ts-expect-error the message of a proof is a string
const numericProof = new NotTransmittedError(404);
// @ts-expect-error the name of a proof is read only
proof.name = "Error";
// @ts-expect-error a transport carries text
void transport.write(new Uint8Array());
// @ts-expect-error the start is a Date
createVirtualTime({ start: 0 });
// @ts-expect-error the number of pending tasks is read only
time.pending = 0;
// @ts-expect-error a seed is required
createSeededIds();
// @ts-expect-error a seed is a number
createSeededIds("23");
// @ts-expect-error the default ports stay internal
export { systemClock } from "../src/rpc/index.js";

export const positive = [
  scheduler,
  ids,
  rootClock,
  virtualClock,
  virtualScheduler,
  advanced,
  pending,
  seeded,
  proofError,
  proofName,
  rootProof,
  refusing,
];
export const negative = [
  noDate,
  dateNow,
  noCancel,
  numericIds,
  syncWrite,
  deafListener,
  numericProof,
];
