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

/** One line of evidence: what was decided, and what the wire then carried. */
export type FaultRecord =
  | (Omit<FaultFrame, "info"> & {
      readonly type: "decision";
      readonly action: FaultAction;
      readonly at: number;
    })
  /** A text handed to the socket (`sent`) or to the core (`received`). */
  | {
      readonly type: "delivery";
      readonly connection: number;
      readonly direction: "sent" | "received";
      /** The index of the frame it comes from. */
      readonly index: number;
      readonly text: string;
      readonly at: number;
    }
  /** A frame delayed or held that the end of its connection left undelivered. */
  | {
      readonly type: "undelivered";
      readonly connection: number;
      readonly direction: "sent" | "received";
      readonly index: number;
      readonly at: number;
    }
  /**
   * The plan threw or answered no `FaultAction`: the frame is not delivered and
   * the connection closes with 1011, so that a broken plan never passes for one
   * that applied.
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
}

/** The evidence of a wrapper, for every connection it carried. */
export interface FaultTrace {
  /** The records kept, oldest first. */
  records(): readonly FaultRecord[];
  /** How many records were evicted: a verdict over `records()` is partial when it is not 0. */
  lost(): number;
}

const valid = (action: unknown): action is FaultAction => {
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
          (Number.isSafeInteger(value.copies) && (value.copies as number) >= 1)) &&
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
}

/** A frame waiting, delayed or held, until delivered or left by the close. */
interface Pending {
  readonly direction: "sent" | "received";
  readonly index: number;
  readonly cancel: () => void;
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
  const { plan, scheduler, add } = ports;
  const indexes = { sent: 0, received: 0 };
  const held: Record<"sent" | "received", { index: number; text: string }[]> = {
    sent: [],
    received: [],
  };
  const pending = new Set<Pending>();
  let ended = false;

  /** Runs the plan on one frame: `put` hands a text on, in its direction. */
  const route = (direction: "sent" | "received", text: string, put: (text: string) => void) => {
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
      if (!valid(action)) throw new TypeError("The plan answered no FaultAction");
    } catch (error) {
      add({ type: "plan-error", connection, direction, index, error });
      if (!ended) socket.close(1011);
      return;
    }
    add({ type: "decision", connection, direction, index, text, action: Object.freeze(action) });
    const deliver = (from: number, value: string) => {
      // A frame due after the end, or a write to a socket that is closing, is
      // never handed on: the socket would throw, the core would hear of a
      // frame after the close.
      if (ended || (direction === "sent" && socket.readyState !== 1)) {
        add({ type: "undelivered", connection, direction, index: from });
        return;
      }
      add({ type: "delivery", connection, direction, index: from, text: value });
      put(value);
    };
    const later = (ms: number, task: () => void) => {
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
        return deliver(index, text);
      case "drop":
        return;
      case "delay":
        return later(action.ms, () => deliver(index, text));
      case "duplicate": {
        deliver(index, text);
        const copies = action.copies ?? 1;
        const repeat = () => {
          for (let copy = 0; copy < copies; copy += 1) deliver(index, text);
        };
        return action.ms === undefined ? repeat() : later(action.ms, repeat);
      }
      case "hold":
        held[direction].push({ index, text });
        return;
      case "release": {
        const waiting = held[direction].splice(0);
        if (action.reverse === true) waiting.reverse();
        if (action.held === "after") deliver(index, text);
        for (const frame of waiting) deliver(frame.index, frame.text);
        if (action.held !== "after") deliver(index, text);
        return;
      }
      case "rewrite":
        return deliver(index, action.text);
      case "close":
        if (action.deliver !== false) deliver(index, text);
        if (!ended) socket.close(action.code ?? 1000);
        return;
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

  const wrapped: Socket = {
    get readyState() {
      return socket.readyState;
    },
    ...(socket.extensions === undefined ? {} : { extensions: socket.extensions }),
    send(text) {
      if (socket.readyState !== 1) return socket.send(text);
      route("sent", text, (value) => socket.send(value));
    },
    ...(socket.sendWithCompletion === undefined
      ? {}
      : {
          sendWithCompletion(text: string, done: (error?: unknown) => void) {
            if (socket.readyState !== 1) return socket.sendWithCompletion!(text, done);
            // The first text handed on now carries the completion; a frame
            // dropped, held or delayed was taken, as a network that has it.
            let completed = false;
            route("sent", text, (value) => {
              if (completed || socket.readyState !== 1) return socket.send(value);
              completed = true;
              socket.sendWithCompletion!(value, done);
            });
            if (!completed) {
              completed = true;
              done();
            }
          },
        }),
    close: (code, reason) => socket.close(code, reason),
    ...(socket.ping === undefined ? {} : { ping: () => socket.ping!() }),
    ...(socket.terminate === undefined ? {} : { terminate: () => socket.terminate!() }),
    listen(listener: SocketListener) {
      socket.listen({
        text: (data) => route("received", data, (value) => listener.text(value)),
        binary: () => listener.binary(),
        oversized: () => listener.oversized(),
        close: (code, clean) => {
          end();
          listener.close(code, clean);
        },
        error: () => listener.error(),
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
  const { plan, clock = systemClock, scheduler = systemScheduler, maxRecords = 4096 } = options;
  if (typeof plan !== "function") throw new TypeError("plan must be a function");
  if (!Number.isSafeInteger(maxRecords) || maxRecords < 1) {
    throw new TypeError("maxRecords must be a positive integer");
  }
  const { add, trace } = createTrace(clock, maxRecords);
  return { ports: { plan, scheduler, add }, trace };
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
