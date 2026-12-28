import type { Role } from "../model/index.js";
import { NotTransmittedError } from "../rpc/index.js";
import type { Scheduler, Transport, TransportListener } from "../rpc/index.js";

/** One write on a memory link. */
export interface MemoryFrame {
  /** The side that writes. */
  readonly from: Role;
  readonly raw: string;
  /** Counts the writes of this side from 0, lost ones included. */
  readonly index: number;
}

/** What becomes of a frame. Every `ms` goes through the scheduler of the link. */
export type MemoryDelivery =
  | { readonly kind: "deliver" }
  /** Loses the frame. Its write still resolves. */
  | { readonly kind: "drop" }
  /** Delivers the frame `ms` milliseconds later. Other frames may overtake it. */
  | { readonly kind: "delay"; readonly ms: number }
  /**
   * Delivers the frame, and `copies` more of it (1 by default, an integer from
   * 1) right after it, or `ms` milliseconds later.
   */
  | { readonly kind: "duplicate"; readonly copies?: number; readonly ms?: number }
  /**
   * Delivers the frame or not, then rejects its write without proof that nothing
   * left: with an `Error` whose `cause` is `cause`, never a `NotTransmittedError`.
   */
  | { readonly kind: "reject"; readonly delivered: boolean; readonly cause?: unknown };

/** One connection between a station and a CSMS, in memory. */
export interface MemoryLink {
  /** The end the station writes to and listens on. */
  readonly station: Transport;
  /** The end the CSMS writes to and listens on. */
  readonly csms: Transport;
  /** Ends the connection for both sides. Further calls do nothing. */
  disconnect(cause?: unknown): void;
  readonly connected: boolean;
}

/** What arrives at one side. */
interface Inbox {
  arrive(raw: string): void;
  subscribe(listener: TransportListener): void;
  /** Queues one call of the listener, for what it must be told by then. */
  wake(): void;
}

/** The end of a link. */
interface End {
  readonly cause: unknown;
  /** The side whose transport closed the link. Absent for `disconnect`. */
  readonly by?: Role;
}

/** What `connectMemory` and `acceptMemory` know of a link. */
export interface LinkInternals {
  /** The end of the link, once it has ended. */
  ended(): End | undefined;
  /** Whether sessions were opened on the link. */
  claimed: boolean;
}

const links = new WeakMap<object, LinkInternals>();

/** What `link` holds. Throws a `TypeError` unless `createMemoryLink` created it. */
export function linkInternals(link: MemoryLink): LinkInternals {
  const internals = links.get(link);
  if (internals === undefined) {
    throw new TypeError("Expected a link that createMemoryLink created");
  }
  return internals;
}

function createInbox(ended: () => End | undefined): Inbox {
  const frames: string[] = [];
  let listener: TransportListener | undefined;
  let toldEnd = false;

  // One call per microtask: a listener that throws holds nothing else back.
  const wake = (): void =>
    queueMicrotask(() => {
      if (listener === undefined) return;
      const end = ended();
      if (end === undefined) {
        const raw = frames.shift();
        if (raw !== undefined) listener.message(raw);
      } else if (!toldEnd) {
        toldEnd = true;
        listener.closed(end.cause);
      }
    });

  return {
    arrive(raw) {
      frames.push(raw);
      wake();
    },
    subscribe(next) {
      listener = next;
      // The end, or the frames kept so far. A call too many finds nothing to tell.
      for (let calls = ended() ? 1 : frames.length; calls > 0; calls -= 1) wake();
    },
    wake,
  };
}

/**
 * Connects a station and a CSMS in memory, with the faults `intercept` asks for.
 * A link ends once, and `connectMemory` or `acceptMemory` opens sessions on it
 * once: to reconnect, create another one.
 *
 * Listeners are always called from a microtask, also once a delay falls due. The
 * frames of one direction keep their order, unless they are delayed. Frames
 * that arrive before a side subscribes are kept, and delivered in order then.
 * Subscribing again replaces the listener. An error thrown by a listener is not
 * caught: the runtime reports it as uncaught, and later frames still arrive.
 *
 * A write that the link refuses delivers nothing, and proves it: it rejects with
 * a `NotTransmittedError`, so a session fails its message as not written. Only
 * a `reject` delivery leaves the outcome of a write unknown. Once
 * the link has ended, by `disconnect` or the `close` of either transport, writes
 * reject with one whose `cause` is the first one given. Frames not
 * delivered yet are discarded, their tasks are canceled, and each side is told
 * `closed` once: upon its first subscription if it had none.
 *
 * @param options.scheduler Runs the delays. Without it, the write of a frame to
 * delay rejects with a `NotTransmittedError` whose `cause` is a `TypeError`.
 * @param options.intercept Decides what becomes of each frame. It is called once
 * per write, synchronously and in write order. Without it, every frame is
 * delivered. The write rejects with a `NotTransmittedError` whose `cause` is
 * the error it throws, or a `RangeError` when the number of copies is not an
 * integer from 1, or a `TypeError` when a `reject` does not say whether it
 * delivered.
 */
export function createMemoryLink(
  options: {
    readonly scheduler?: Scheduler;
    readonly intercept?: (frame: MemoryFrame) => MemoryDelivery;
  } = {},
): MemoryLink {
  const { scheduler, intercept } = options;
  const scheduled = new Set<() => void>();
  let end: End | undefined;

  const inboxes: Readonly<Record<Role, Inbox>> = {
    station: createInbox(() => end),
    csms: createInbox(() => end),
  };

  const disconnect = (cause?: unknown, by?: Role): void => {
    if (end !== undefined) return;
    end = { cause, ...(by && { by }) };
    inboxes.station.wake();
    inboxes.csms.wake();
    for (const cancel of scheduled) cancel();
    scheduled.clear();
  };

  const assertConnected = (): void => {
    if (end !== undefined) {
      throw new NotTransmittedError("The link is disconnected", { cause: end.cause });
    }
  };

  const later = (ms: number, task: () => void): void => {
    if (scheduler === undefined) throw new TypeError("A delayed delivery needs a scheduler");
    const cancel = scheduler.schedule(ms, () => {
      scheduled.delete(cancel);
      task();
    });
    scheduled.add(cancel);
  };

  const deliver = (inbox: Inbox, raw: string, delivery: MemoryDelivery): void => {
    switch (delivery.kind) {
      case "deliver":
        return inbox.arrive(raw);
      case "drop":
        return;
      case "delay":
        return later(delivery.ms, () => inbox.arrive(raw));
      case "duplicate": {
        const { copies = 1, ms } = delivery;
        if (!Number.isInteger(copies) || copies < 1) {
          throw new RangeError("The number of copies must be an integer from 1");
        }
        const repeat = (): void => {
          for (let copy = 0; copy < copies; copy += 1) inbox.arrive(raw);
        };
        // First, since it may throw and nothing must arrive then.
        if (ms !== undefined) later(ms, repeat);
        inbox.arrive(raw);
        if (ms === undefined) repeat();
        return;
      }
      case "reject":
        if (typeof delivery.delivered !== "boolean") {
          throw new TypeError("A rejection must say whether the frame was delivered");
        }
        if (delivery.delivered) inbox.arrive(raw);
        return;
      default:
        throw new TypeError("Unknown memory delivery");
    }
  };

  const createTransport = (from: Role, to: Role): Transport => {
    let written = 0;
    return Object.freeze({
      async write(raw: string) {
        assertConnected();
        if (intercept === undefined) return inboxes[to].arrive(raw);
        const index = written;
        written += 1;
        // Nothing arrived: what is thrown before an arrival leaves nothing behind.
        const refuse = (error: unknown): NotTransmittedError =>
          new NotTransmittedError("The memory link delivered nothing", { cause: error });
        let delivery: MemoryDelivery;
        try {
          delivery = intercept(Object.freeze({ from, raw, index }));
        } catch (error) {
          throw refuse(error);
        }
        // It may have disconnected the link: the write then rejects as on a link ended before.
        assertConnected();
        try {
          deliver(inboxes[to], raw, delivery);
        } catch (error) {
          throw refuse(error);
        }
        // Outside the refusals: this error must not prove that nothing left.
        if (delivery.kind === "reject") {
          throw new Error("The memory link left the outcome of the write unknown", {
            cause: delivery.cause,
          });
        }
      },
      subscribe: inboxes[from].subscribe,
      close: () => disconnect(undefined, from),
    });
  };

  const link = Object.freeze({
    station: createTransport("station", "csms"),
    csms: createTransport("csms", "station"),
    disconnect: (cause?: unknown) => disconnect(cause),
    get connected() {
      return end === undefined;
    },
  });
  links.set(link, { ended: () => end, claimed: false });
  return link;
}
