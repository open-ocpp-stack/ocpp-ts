// Sessions for the tests: with a transport of their own, or in pairs.
import { createCsms, createStation, defineOffer } from "../src/index.js";
import type {
  BindingFor,
  Clock,
  Deadlines,
  HandlerLimits,
  IdGenerator,
  Middleware,
  QueueLimits,
  Result,
  Role,
  Scheduler,
  SessionEvent,
  Transport,
  TransportListener,
} from "../src/index.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { createEndpointEvents } from "../src/rpc/endpoint-events.js";
import type { CallHistory } from "../src/rpc/engine.js";
import { createHistory } from "../src/rpc/history.js";
import { resolveDeadlines, resolveLimits } from "../src/rpc/outbound.js";
import { systemClock } from "../src/rpc/ports.js";
import { openSession } from "../src/rpc/session.js";
import { createVirtualTime } from "../src/testing/index.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import { connectMemory } from "../src/transports/memory.js";
import { schemas as schemas12 } from "../src/validation/v12.js";
import { schemas as schemas15 } from "../src/validation/v15.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { schemas as schemas21 } from "../src/validation/v21.js";

/** OCPP 1.2 and 1.5 on the JSON binding this project derives (ADR 0008). */
export const offer12 = defineOffer({ version: "1.2", binding: "json", schemas: schemas12 });
export const offer15 = defineOffer({ version: "1.5", binding: "json", schemas: schemas15 });
export const offer16 = defineOffer({ version: "1.6", binding: "json", schemas: schemas16 });
export const offer201 = defineOffer({ version: "2.0.1", binding: "json", schemas: schemas201 });
export const offer21 = defineOffer({ version: "2.1", binding: "json", schemas: schemas21 });

/** A 1.6 `BootNotification` request and the CSMS reply that accepts it. */
export const boot = { chargePointVendor: "Example", chargePointModel: "A" } as const;
export const accepted = {
  status: "Accepted",
  currentTime: "2026-01-01T00:00:00Z",
  interval: 60,
} as const;

const internals = {
  "1.2": offerInternals(offer12),
  "1.5": offerInternals(offer15),
  "1.6": offerInternals(offer16),
  "2.0.1": offerInternals(offer201),
  "2.1": offerInternals(offer21),
};

/** Ids "1", "2"… for the tests that name them in the frames they send. */
export function countingIds(): IdGenerator {
  let last = 0;
  return { next: () => String(++last) };
}

export function unwrap<T>(result: Result<T, unknown>): T {
  if (!result.ok) throw new Error(`Expected a success: ${JSON.stringify(result.error)}`);
  return result.value;
}

export const connect16 = () =>
  unwrap(connectMemory(createStation({ offers: [offer16] }), createCsms({ offers: [offer16] })));

export const connect21 = () =>
  unwrap(connectMemory(createStation({ offers: [offer21] }), createCsms({ offers: [offer21] })));

/**
 * A session over a transport that `write` stands for, and what that transport
 * calls. A SOAP session exchanges its messages as JSON frames too: no endpoint
 * offers SOAP before the SOAP binding exists (#30, #31).
 */
export function openPeer<
  V extends keyof typeof internals,
  R extends Role,
  B extends BindingFor<V> = "json",
>(
  version: V,
  role: R,
  write: Transport["write"],
  options: {
    readonly binding?: B;
    readonly offer?: OfferInternals<V>;
    readonly clock?: Clock;
    /** Default: one that never runs a task. */
    readonly scheduler?: Scheduler;
    readonly limits?: Partial<QueueLimits>;
    readonly deadlines?: Deadlines;
    /** Called with what the session subscribes, before `subscribe` returns. */
    readonly onSubscribe?: (listener: TransportListener) => void;
    readonly observation?: "metadata" | "raw";
    readonly middleware?: readonly Middleware[];
    readonly handlers?: HandlerLimits;
    /** Default: its own. */
    readonly history?: CallHistory;
    /** Default: those of `countingIds`. */
    readonly ids?: IdGenerator;
  } = {},
) {
  let listener!: TransportListener;
  const {
    binding = "json" as B,
    offer = internals[version] as unknown as OfferInternals<V>,
    clock = systemClock,
    // Virtual: no deadline elapses, and no timer is left behind.
    scheduler = createVirtualTime().scheduler,
    middleware = [],
    handlers: { maxInFlight = 16, maxOverdue = 64, deadlineMs = 30_000 } = {},
  } = options;
  const session = openSession({
    offer,
    binding,
    role,
    clock,
    scheduler,
    middleware,
    handlers: { maxInFlight, maxOverdue, deadlineMs },
    ids: options.ids ?? countingIds(),
    limits: resolveLimits(options.limits),
    deadlines: resolveDeadlines(options.deadlines),
    history: options.history ?? createHistory(),
    identity: "station",
    observation: options.observation,
    transport: {
      write,
      subscribe: (subscribed) => {
        listener = subscribed;
        options.onSubscribe?.(subscribed);
      },
      close: () => {},
    },
    // Its own clock and ids: the session alone reads `options.clock` and `options.ids`.
    endpoint: {
      events: createEndpointEvents(systemClock, countingIds()),
      connectionId: "connection",
      initiator: () => "network",
    },
  });
  return { session, listener };
}

/** What an engine takes to handle messages, for the tests that use neither. */
export const handling = {
  session: {},
  connection: { identity: "station" },
  middleware: [],
  limits: { maxInFlight: 16, maxOverdue: 64, deadlineMs: 1000 },
};

/** What an event reports, whatever its position and its time. */
export function reported({ sequence, at, ...occurrence }: SessionEvent) {
  void [sequence, at];
  return occurrence;
}

/** Calls `target` as plain JavaScript does, past the types. */
export const untyped = (target: unknown, ...values: readonly unknown[]): unknown =>
  Reflect.apply(target as () => unknown, undefined, values);

/** Values that look like `value` and are not it. */
export const forgeries = (value: object): readonly (readonly [string, unknown])[] => [
  ["spread", { ...value }],
  ["JSON copy", JSON.parse(JSON.stringify(value))],
  ["structured clone", structuredClone(value)],
  ["Object.create", Object.create(value)],
  ["proxy", new Proxy(value, {})],
  ["frozen literal", Object.freeze({ version: "1.6", binding: "json", role: "station" })],
  ["null", null],
  ["string", "1.6"],
  ["nothing", undefined],
];
