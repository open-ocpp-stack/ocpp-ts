// A station and a CSMS over a memory link, through the public API only.
import { afterEach, beforeEach, expect } from "vite-plus/test";
import {
  call,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
  submit,
} from "../src/index.js";
import type {
  CallOptions,
  Deadlines,
  HandlerLimits,
  Operation,
  QueueLimits,
  Result,
  Role,
  SessionEvent,
} from "../src/index.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import type { MemoryDelivery, MemoryFrame } from "../src/transports/memory.js";
import { defineAction, defineDataTransfer } from "../src/validation/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { schemas as schemas21 } from "../src/validation/v21.js";
import { reported, untyped, unwrap } from "./session-peer.js";

export const editions = ["1.6", "2.0.1", "2.1"] as const;
export type Edition = (typeof editions)[number];
export const peerOf = { station: "csms", csms: "station" } as const;
export const at = "2026-01-01T00:00:00Z";

const draft4 = { $schema: "http://json-schema.org/draft-04/schema#" } as const;
const closed = (name: string, schema: object) => ({
  ...draft4,
  type: "object",
  properties: { [name]: schema },
  required: [name],
  additionalProperties: false,
});

const extensions = {
  actions: [
    defineAction({
      action: "VendorPing",
      request: closed("at", { type: "string" }),
      response: closed("alive", { type: "boolean" }),
      routes: [{ sender: "csms", receiver: "station" }],
    }),
  ],
  dataTransfer: [
    defineDataTransfer({
      vendorId: "Example",
      messageId: "m",
      request: { ...draft4, type: "string", maxLength: 4 },
      response: { ...draft4, type: "string", enum: ["pong"] },
      required: true,
    }),
  ],
};
const schemaSets = { "1.6": schemas16, "2.0.1": schemas201, "2.1": schemas21 };
const offerOf = (version: Edition) =>
  defineOffer({
    version,
    binding: "json",
    schemas: schemaSets[version],
    extensions,
  } as unknown as Parameters<typeof defineOffer<Edition>>[0]);

export interface Deferred {
  readonly promise: Promise<unknown>;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
}

export function deferred(): Deferred {
  let resolve!: Deferred["resolve"];
  let reject!: Deferred["reject"];
  const promise = new Promise<unknown>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** Fails the test that leaves a rejection unhandled. */
export function watchRejections(): void {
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
}

/** Keeps the errors that the runtime reports as uncaught, and gives those of the test so far. */
export function watchUncaught(): () => Promise<unknown[]> {
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
  const uncaught: unknown[] = [];
  let others: NodeJS.UncaughtExceptionListener[] = [];
  beforeEach(() => {
    others = process.listeners("uncaughtException");
    process.removeAllListeners("uncaughtException");
    process.on("uncaughtException", (error) => void uncaught.push(error.message));
  });
  afterEach(async () => {
    await turn();
    process.removeAllListeners("uncaughtException");
    for (const other of others) process.on("uncaughtException", other);
    uncaught.length = 0;
  });
  return async () => {
    await turn();
    return uncaught;
  };
}

export const eventTypes = [
  "call-result-error",
  "compatibility",
  "duplicate-call",
  "frame",
  "handler-error",
  "invalid-payload",
  "invalid-response",
  "late-response",
  "overload",
  "queue-full",
  "receive-error",
  "refused-frame",
  "write-failure",
] as const satisfies readonly SessionEvent["type"][];

/** Every type of event a session tells, but those of an option: `eventTypes` and two of its CALLs. */
export const sessionEventTypes = [
  ...eventTypes,
  "unanswered-call",
  "message-queued",
] as const satisfies readonly SessionEvent["type"][];

type Outcome = Promise<Result<unknown, unknown>>;

export interface Settings {
  readonly handlers?: HandlerLimits;
  readonly limits?: Partial<QueueLimits>;
  readonly deadlines?: Deadlines;
}

/** Both ends of a connection. Payloads have no static type here. */
export function connect(
  version: Edition,
  seeds = { station: 1, csms: 2 },
  settings: Partial<Record<Role, Settings>> = {},
  /** Told of each frame, and what becomes of it. */
  delivery: (frame: MemoryFrame) => MemoryDelivery = () => ({ kind: "deliver" }),
) {
  const time = createVirtualTime({ start: new Date(at) });
  const frames: MemoryFrame[] = [];
  const link = createMemoryLink({
    scheduler: time.scheduler,
    intercept: (frame) => {
      frames.push(frame);
      return delivery(frame);
    },
  });
  const options = (role: Role) => ({
    offers: [offerOf(version)] as const,
    clock: time.clock,
    scheduler: time.scheduler,
    ids: createSeededIds(seeds[role]),
    ...settings[role],
  });
  const sessions = unwrap(
    connectMemory(createStation(options("station")), createCsms(options("csms")), { link }),
  );

  const side = (role: Role) => {
    const session = sessions[role];
    const events: ReturnType<typeof reported>[] = [];
    for (const type of eventTypes) {
      onEvent(session, type, (event) => void events.push(reported(event)));
    }
    return {
      session,
      call: (action: string, request: unknown, options?: CallOptions) =>
        untyped(call, session, action, request, options) as Outcome,
      submit: (action: string, request: unknown, options?: CallOptions) =>
        untyped(submit, session, action, request, options) as Operation<unknown>,
      handle: (action: string, handler: (request: never) => unknown) =>
        untyped(onCall, session, action, handler),
      /** The events but those of the frames. */
      faults: () => events.filter(({ type }) => type !== "frame"),
      /** The frames this side wrote, those it was made to write included. */
      sent: () =>
        frames.filter(({ from }) => from === role).map(({ raw }) => JSON.parse(raw) as unknown),
      /** Writes a frame on the link as this side, past its session. */
      inject: async (frame: unknown) => {
        await link[role].write(typeof frame === "string" ? frame : JSON.stringify(frame));
        await time.advance(0);
      },
    };
  };
  return { time, link, frames, station: side("station"), csms: side("csms") };
}

export type Side = ReturnType<typeof connect>["station"];
