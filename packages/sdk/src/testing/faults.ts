// Deterministic fault injection beneath the session (#33, ADR 0018): a wrapper
// of the WebSocket adapter contract whose sockets pass every text frame
// through a plan. Nothing in `rpc` or the session changes; a connection opened
// without the wrapper meets no fault. Faults stay inside valid framing: a frame
// is lost, late, repeated, held back, replaced by another TEXT frame, or ends
// the connection with a close frame. Framing and TLS faults are #285's.
import { systemClock, systemScheduler } from "../rpc/ports.js";
import type { Clock, Scheduler } from "../rpc/ports.js";
import type { ClientAdapter, ClientOutcome } from "../transports/websocket/core/client.js";
import type { ServerAdapter, UpgradeRequest } from "../transports/websocket/core/server.js";
import type {
  AcceptedSocket,
  ClientSocket,
  ConnectionInfo,
  Socket,
  SocketListener,
} from "../transports/websocket/core/socket.js";

/** One text frame, as the plan sees it. */
export interface FaultFrame {
  /** From 0, one per connection the wrapper opened or accepted. */
  readonly connection: number;
  /** `sent`: written by the local side. `received`: arrived from the peer. */
  readonly direction: "sent" | "received";
  /** From 0, per connection and direction. */
  readonly index: number;
  readonly text: string;
  /** What a CSMS knows of the connection; absent on the station side. */
  readonly info?: ConnectionInfo;
}

/** What becomes of a frame. Every `ms` goes through the scheduler of the wrapper. */
export type FaultAction =
  | { readonly kind: "deliver" }
  /** Lost: a write still succeeds, as if the network lost it after the socket took it. */
  | { readonly kind: "drop" }
  /** Delivered `ms` later; later frames may overtake it. */
  | { readonly kind: "delay"; readonly ms: number }
  /** Delivered, then `copies` more (default 1), at once or `ms` later. */
  | { readonly kind: "duplicate"; readonly copies?: number; readonly ms?: number }
  /** Held back, in its direction, until a `release`. */
  | { readonly kind: "hold" }
  /**
   * Delivers the frames held in this direction and this one: the held ones
   * `before` it (default) or `after` it, in the order they were held, or the
   * reverse with `reverse`.
   */
  | {
      readonly kind: "release";
      readonly held?: "before" | "after";
      readonly reverse?: boolean;
    }
  /** Another text delivered in its place, in one TEXT frame. */
  | { readonly kind: "rewrite"; readonly text: string }
  /**
   * Starts the closing handshake with `code` (1000, or 3000 to 4999) after the
   * frame is delivered, or instead of delivering it with `deliver: false`.
   */
  | { readonly kind: "close"; readonly code?: number; readonly deliver?: boolean };

/** Decides each frame. Pure in a deterministic test: of the frame alone. */
export type FaultPlan = (frame: FaultFrame) => FaultAction;

/** One line of evidence: what was decided, and what was then handed on. */
export type FaultRecord =
  | (Omit<FaultFrame, "info"> & {
      readonly type: "decision";
      readonly action: FaultAction;
      readonly at: number;
    })
  /**
   * A text the next layer accepted: the socket took it (`sent`; with
   * `sendWithCompletion`, once the runtime reported the write), or the core's
   * listener returned (`received`). It proves nothing about the remote peer.
   */
  | {
      readonly type: "delivery";
      readonly connection: number;
      readonly direction: "sent" | "received";
      /** The index of the frame it comes from. */
      readonly index: number;
      readonly text: string;
      readonly at: number;
    }
  /**
   * A text handed to a socket that reports when it wrote, `sendWithCompletion`:
   * its `delivery` or `delivery-failed` follows once the runtime completes the
   * write. Writes may complete in another order than they were handed over, so
   * this record gives the order of the writes, and the outcomes the order of
   * their completions.
   */
  | {
      readonly type: "written";
      readonly connection: number;
      readonly direction: "sent";
      readonly index: number;
      readonly text: string;
      readonly at: number;
    }
  /** A text the next layer refused: the socket threw, or reported a failed write. */
  | {
      readonly type: "delivery-failed";
      readonly connection: number;
      readonly direction: "sent" | "received";
      readonly index: number;
      readonly text: string;
      readonly error: unknown;
      readonly at: number;
    }
  /**
   * A frame delayed or held that was never handed on: its connection ended, or
   * its socket was no longer open when it was due.
   */
  | {
      readonly type: "undelivered";
      readonly connection: number;
      readonly direction: "sent" | "received";
      readonly index: number;
      readonly at: number;
    }
  /**
   * The plan threw, answered no `FaultAction`, or answered one past a bound of
   * the wrapper: the frame is not handed on, a write reports the error rather
   * than a success, and the connection closes with 1011, so that a broken plan
   * never passes for one that applied.
   */
  | {
      readonly type: "plan-error";
      readonly connection: number;
      readonly direction: "sent" | "received";
      readonly index: number;
      readonly error: unknown;
      readonly at: number;
    };

export interface FaultOptions {
  readonly plan: FaultPlan;
  readonly clock?: Clock;
  readonly scheduler?: Scheduler;
  /** Records kept, the oldest evicted past it. Default 4,096. */
  readonly maxRecords?: number;
  /**
   * Frames a connection may hold back or keep delayed at once, both directions
   * together. Past it, the action is a `plan-error`. Default 1,024.
   */
  readonly maxWaiting?: number;
  /** The most `copies` of one `duplicate`. Default 64. */
  readonly maxCopies?: number;
}

/** The evidence of a wrapper, for every connection it carried. */
export interface FaultTrace {
  /** The records kept, oldest first. */
  records(): readonly FaultRecord[];
  /** How many records were evicted: a verdict over `records()` is partial when it is not 0. */
  lost(): number;
}

const valid = (action: unknown, maxCopies: number): action is FaultAction => {
  if (typeof action !== "object" || action === null) return false;
  const value = action as Record<string, unknown>;
  const ms = (ms: unknown) => typeof ms === "number" && Number.isFinite(ms) && ms >= 0;
  switch (value.kind) {
    case "deliver":
    case "drop":
    case "hold":
      return true;
    case "delay":
      return ms(value.ms);
    case "duplicate":
      return (
        (value.copies === undefined ||
          (Number.isSafeInteger(value.copies) &&
            (value.copies as number) >= 1 &&
            (value.copies as number) <= maxCopies)) &&
        (value.ms === undefined || ms(value.ms))
      );
    case "release":
      return (
        (value.held === undefined || value.held === "before" || value.held === "after") &&
        (value.reverse === undefined || typeof value.reverse === "boolean")
      );
    case "rewrite":
      return typeof value.text === "string";
    case "close": {
      const { code } = value;
      return (
        (code === undefined ||
          code === 1000 ||
          (Number.isSafeInteger(code) && (code as number) >= 3000 && (code as number) <= 4999)) &&
        (value.deliver === undefined || typeof value.deliver === "boolean")
      );
    }
    default:
      return false;
  }
};

function createTrace(clock: Clock, maxRecords: number) {
  const kept: FaultRecord[] = [];
  let head = 0;
  let lost = 0;
  return {
    add(record: Record<string, unknown>) {
      kept.push(Object.freeze({ ...record, at: clock.now() }) as FaultRecord);
      if (kept.length - head > maxRecords) {
        kept[head] = undefined as unknown as FaultRecord;
        head += 1;
        lost += 1;
        if (head > 64 && head * 2 > kept.length) {
          kept.splice(0, head);
          head = 0;
        }
      }
    },
    trace: Object.freeze({
      records: () => kept.slice(head),
      lost: () => lost,
    }) satisfies FaultTrace,
  };
}

interface Ports {
  readonly plan: FaultPlan;
  readonly scheduler: Scheduler;
  readonly add: (record: Record<string, unknown>) => void;
  readonly maxWaiting: number;
  readonly maxCopies: number;
}

/** A frame waiting, delayed, until delivered or left by the close. */
interface Pending {
  readonly direction: "sent" | "received";
  readonly index: number;
  readonly cancel: () => void;
}

/** One text to hand on, with the frame it comes from. */
interface Unit {
  readonly index: number;
  readonly text: string;
}

/**
 * The same socket, its text frames passed through the plan in both directions.
 * Everything else, the close, the ping, the state and the extensions, is the
 * socket's own.
 */
function faultySocket<S extends Socket>(
  socket: S,
  connection: number,
  info: ConnectionInfo | undefined,
  ports: Ports,
): S {
  const { plan, scheduler, add, maxWaiting, maxCopies } = ports;
  const indexes = { sent: 0, received: 0 };
  const held: Record<"sent" | "received", Unit[]> = { sent: [], received: [] };
  const pending = new Set<Pending>();
  let ended = false;
  const waiting = () => pending.size + held.sent.length + held.received.length;

  const closeQuietly = (code: number) => {
    try {
      socket.close(code);
    } catch {
      // A runtime that refuses this code: the adapter's to map, the socket's to end.
    }
  };

  /**
   * Hands `unit` on with `put`, and records what became of it. Never throws:
   * a refusal is a `delivery-failed`, and is returned for the caller to raise
   * when the frame is the write in progress.
   */
  const handOn = (
    direction: "sent" | "received",
    unit: Unit,
    put: (text: string) => void,
  ): { readonly error: unknown } | undefined => {
    // A frame due after the end, or a write to a socket no longer open, is
    // never handed on: the socket would throw, the core would hear of a frame
    // after the close.
    if (ended || (direction === "sent" && socket.readyState !== 1)) {
      add({ type: "undelivered", connection, direction, index: unit.index });
      return undefined;
    }
    try {
      put(unit.text);
    } catch (error) {
      add({ type: "delivery-failed", connection, direction, ...unit, error });
      return { error };
    }
    add({ type: "delivery", connection, direction, ...unit });
    return undefined;
  };

  /**
   * Runs the plan on one frame. `own` hands the frame's own text on, and may
   * throw; `other` hands on any other text (a copy, a held frame) and never
   * throws. Returns whether the frame's own text was handed on now, or a plan
   * error.
   */
  const route = (
    direction: "sent" | "received",
    text: string,
    own: (unit: Unit) => void,
    other: (unit: Unit) => void,
  ): "now" | "later" | { readonly planError: unknown } => {
    const index = indexes[direction];
    indexes[direction] += 1;
    const frame: FaultFrame = {
      connection,
      direction,
      index,
      text,
      ...(info === undefined ? {} : { info }),
    };
    let action: FaultAction;
    try {
      action = plan(Object.freeze(frame));
      if (!valid(action, maxCopies)) throw new TypeError("The plan answered no FaultAction");
      const waits =
        action.kind === "hold" ||
        action.kind === "delay" ||
        (action.kind === "duplicate" && action.ms !== undefined);
      if (waits && waiting() >= maxWaiting) {
        throw new RangeError("More frames held or delayed than maxWaiting");
      }
    } catch (thrown) {
      // `throw undefined` would read as a success to a completion callback.
      const error =
        thrown instanceof Error
          ? thrown
          : new Error("The plan threw a value that is no Error", { cause: thrown });
      add({ type: "plan-error", connection, direction, index, error });
      if (!ended) closeQuietly(1011);
      return { planError: error };
    }
    add({ type: "decision", connection, direction, index, text, action: Object.freeze(action) });
    const unit: Unit = { index, text };
    const later = (ms: number, task: () => void) => {
      // Ended meanwhile, by the frame's own write: nothing is scheduled, so the
      // end releases every resource at once.
      if (ended) {
        add({ type: "undelivered", connection, direction, index });
        return;
      }
      const entry: Pending = {
        direction,
        index,
        cancel: scheduler.schedule(ms, () => {
          pending.delete(entry);
          task();
        }),
      };
      pending.add(entry);
    };
    switch (action.kind) {
      case "deliver":
        own(unit);
        return "now";
      case "drop":
        return "later";
      case "delay":
        later(action.ms, () => other(unit));
        return "later";
      case "duplicate": {
        const copies = action.copies ?? 1;
        const repeat = () => {
          for (let copy = 0; copy < copies; copy += 1) other(unit);
        };
        own(unit);
        if (action.ms === undefined) repeat();
        else later(action.ms, repeat);
        return "now";
      }
      case "hold":
        held[direction].push(unit);
        return "later";
      case "release": {
        const released = held[direction].splice(0);
        if (action.reverse === true) released.reverse();
        if (action.held === "after") own(unit);
        for (const frame of released) other(frame);
        if (action.held !== "after") own(unit);
        return "now";
      }
      case "rewrite":
        own({ index, text: action.text });
        return "now";
      case "close":
        if (action.deliver !== false) own(unit);
        if (!ended) closeQuietly(action.code ?? 1000);
        return action.deliver !== false ? "now" : "later";
    }
  };

  /** The end of the connection: what is still delayed or held is never delivered. */
  const end = () => {
    if (ended) return;
    ended = true;
    for (const entry of pending) {
      entry.cancel();
      add({ type: "undelivered", connection, direction: entry.direction, index: entry.index });
    }
    pending.clear();
    for (const direction of ["sent", "received"] as const) {
      for (const frame of held[direction].splice(0)) {
        add({ type: "undelivered", connection, direction, index: frame.index });
      }
    }
  };

  const sendPlain = (text: string) => socket.send(text);

  /**
   * Hands a text to the socket, its own or another frame's. On a socket that
   * reports when it wrote, every write goes through `sendWithCompletion`, so
   * that a write the runtime fails later is traced as `delivery-failed`, never
   * as a `delivery`; `done` is the caller's completion, for the frame's own
   * text only. A refusal the socket throws is returned, for the caller to
   * raise or not.
   */
  const handSent = (
    unit: Unit,
    done?: (error?: unknown) => void,
  ): { readonly error: unknown } | undefined => {
    const complete = socket.sendWithCompletion;
    if (complete === undefined) return handOn("sent", unit, sendPlain);
    if (ended || socket.readyState !== 1) {
      add({ type: "undelivered", connection, direction: "sent", index: unit.index });
      done?.(new Error("The socket closed before the write"));
      return undefined;
    }
    add({ type: "written", connection, direction: "sent", ...unit });
    try {
      complete.call(socket, unit.text, (error?: unknown) => {
        add(
          // `ws` reports a success with `null`.
          error === undefined || error === null
            ? { type: "delivery", connection, direction: "sent", ...unit }
            : { type: "delivery-failed", connection, direction: "sent", ...unit, error },
        );
        done?.(error);
      });
    } catch (error) {
      add({ type: "delivery-failed", connection, direction: "sent", ...unit, error });
      done?.(error);
      return { error };
    }
    return undefined;
  };

  /** A plain write: the frame's own refusal is raised, as the socket would. */
  const send = (text: string) => {
    if (socket.readyState !== 1) return socket.send(text);
    let refused: { readonly error: unknown } | undefined;
    const outcome = route(
      "sent",
      text,
      (unit) => (refused ??= handSent(unit)),
      (unit) => void handSent(unit),
    );
    if (typeof outcome === "object") throw outcome.planError;
    if (refused !== undefined) throw refused.error;
  };

  /**
   * A write with completion: the completion belongs to the frame's own text,
   * never to a copy or a released frame, whose completions only feed the
   * trace. A frame dropped, held or delayed completes at once, as a network
   * that took it; a plan error completes with the error.
   */
  const sendWithCompletion = (text: string, done: (error?: unknown) => void) => {
    if (socket.readyState !== 1) return socket.sendWithCompletion!(text, done);
    const outcome = route(
      "sent",
      text,
      // Run at most once, synchronously, inside `route`: a delayed frame goes
      // out through `other`, after its completion.
      (unit) => void handSent(unit, done),
      (unit) => void handSent(unit),
    );
    if (typeof outcome === "object") return done(outcome.planError);
    if (outcome === "later") done();
  };

  const wrapped: Socket = {
    get readyState() {
      return socket.readyState;
    },
    ...(socket.extensions === undefined ? {} : { extensions: socket.extensions }),
    send,
    ...(socket.sendWithCompletion === undefined ? {} : { sendWithCompletion }),
    close: (code, reason) => socket.close(code, reason),
    ...(socket.ping === undefined ? {} : { ping: () => socket.ping!() }),
    ...(socket.terminate === undefined ? {} : { terminate: () => socket.terminate!() }),
    listen(listener: SocketListener) {
      const toCore = (text: string) => listener.text(text);
      socket.listen({
        text: (data) => {
          let refused: { readonly error: unknown } | undefined;
          route(
            "received",
            data,
            (unit) => (refused ??= handOn("received", unit, toCore)),
            (unit) => void handOn("received", unit, toCore),
          );
          // The core's own throw, raised to the runtime as it would be unwrapped.
          if (refused !== undefined) throw refused.error;
        },
        binary: () => listener.binary(),
        oversized: () => listener.oversized(),
        close: (code, clean) => {
          end();
          listener.close(code, clean);
        },
        error: (closing) => listener.error(closing),
        pong: () => listener.pong(),
      });
    },
  };
  // Read live, and only where the runtime tells.
  if ("bufferedAmount" in socket) {
    Object.defineProperty(wrapped, "bufferedAmount", { get: () => socket.bufferedAmount });
  }
  // The protocol of a client socket, the connection of an accepted one.
  return Object.assign(
    wrapped,
    "protocol" in socket ? { protocol: (socket as unknown as ClientSocket).protocol } : {},
    "connection" in socket ? { connection: (socket as unknown as AcceptedSocket).connection } : {},
  ) as unknown as S;
}

function ports(options: FaultOptions) {
  const {
    plan,
    clock = systemClock,
    scheduler = systemScheduler,
    maxRecords = 4096,
    maxWaiting = 1024,
    maxCopies = 64,
  } = options;
  if (typeof plan !== "function") throw new TypeError("plan must be a function");
  for (const [name, value] of [
    ["maxRecords", maxRecords],
    ["maxWaiting", maxWaiting],
    ["maxCopies", maxCopies],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new TypeError(`${name} must be a positive integer`);
    }
  }
  const { add, trace } = createTrace(clock, maxRecords);
  return { ports: { plan, scheduler, add, maxWaiting, maxCopies }, trace };
}

/**
 * A client adapter whose connections pass every text frame through `plan`, in
 * both directions: for a station under test, through `connectWebSocket`. A
 * malformed option throws a `TypeError`. Test only: nothing nominal imports it.
 */
export function createFaultyClient(
  client: ClientAdapter,
  options: FaultOptions,
): { readonly client: ClientAdapter; readonly trace: FaultTrace } {
  if (typeof client?.open !== "function") throw new TypeError("client must be a ClientAdapter");
  const { ports: shared, trace } = ports(options);
  let connections = 0;
  const faulty: ClientAdapter = {
    ...(client.capabilities === undefined ? {} : { capabilities: client.capabilities }),
    open(url, protocols, limits, done, open) {
      return client.open(
        url,
        protocols,
        limits,
        (outcome: ClientOutcome) => {
          if (outcome.kind !== "open") return done(outcome);
          const connection = connections;
          connections += 1;
          done({
            kind: "open",
            socket: faultySocket(outcome.socket, connection, undefined, shared),
          });
        },
        open,
      );
    },
  };
  return Object.freeze({ client: Object.freeze(faulty), trace });
}

/**
 * A server adapter whose accepted connections pass every text frame through
 * `plan`, in both directions: for a CSMS under test, through `listenWebSocket`.
 * `plan` gets each connection's `info`, to fault one station and spare another.
 */
export function createFaultyServer(
  server: ServerAdapter,
  options: FaultOptions,
): { readonly server: ServerAdapter; readonly trace: FaultTrace } {
  if (typeof server?.listen !== "function") throw new TypeError("server must be a ServerAdapter");
  const { ports: shared, trace } = ports(options);
  let connections = 0;
  const faulty: ServerAdapter = {
    listen(upgrade, listenOptions) {
      return server.listen(
        (request: UpgradeRequest) =>
          upgrade({
            connection: request.connection,
            protocols: request.protocols,
            refuse: (status) => request.refuse(status),
            abort: () => request.abort(),
            accept: (protocol, done) =>
              request.accept(protocol, (socket) => {
                if (socket === undefined) return done(undefined);
                const connection = connections;
                connections += 1;
                done(faultySocket(socket, connection, socket.connection, shared));
              }),
          }),
        listenOptions,
      );
    },
  };
  return Object.freeze({ server: Object.freeze(faulty), trace });
}
