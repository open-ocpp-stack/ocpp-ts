// The station side of the Lab: one WebSocket to a CSMS under test, with no
// endpoint and no session behind it.
import type { Result } from "../model/index.js";
import type { HandshakeFailure } from "../rpc/handshake.js";
import { systemClock, systemScheduler, uuidIds } from "../rpc/ports.js";
import type { Clock, IdGenerator, Scheduler } from "../rpc/ports.js";
import { DEFAULT_MAX_FRAME_BYTES } from "../transports/websocket/core/bridge.js";
import { networkFailure } from "../transports/websocket/core/client.js";
import type {
  ClientAdapter,
  ClientOpenOptions,
  ClientOutcome,
} from "../transports/websocket/core/client.js";
import { checkCaptureLimits, labConnection } from "./connection.js";
import type { LabCaptureLimits, LabConnection, LabFrame } from "./connection.js";

export interface ConnectLabOptions {
  /** The whole URL, identity included: the Lab neither builds nor checks it. */
  readonly url: string;
  readonly client: ClientAdapter;
  /** The subprotocols offered, in order: any token, OCPP or not. */
  readonly protocols: readonly string[];
  /**
   * Headers and TLS material of the upgrade, given to the adapter as they are:
   * no security profile is planned or checked. An adapter that does not declare
   * the capability they need is a `TypeError`.
   */
  readonly open?: ClientOpenOptions;
  /** Default 30,000; also bounds the closing handshake. */
  readonly handshakeTimeoutMs?: number;
  readonly limits?: LabCaptureLimits & { readonly maxFrameBytes?: number };
  /**
   * Each frame of the connection, sent or received, once and in the order of
   * `sequence`, from the first one, which may come before `connectLab` resolves,
   * and even one the capture does not keep. It observes: what it throws, or a
   * rejection of what it returns, goes nowhere.
   */
  readonly onFrame?: (frame: LabFrame) => unknown;
  readonly clock?: Clock;
  readonly scheduler?: Scheduler;
  /** Gives the ids of `sendCall`. */
  readonly ids?: IdGenerator;
  readonly signal?: AbortSignal;
}

/** A handshake the Lab could not complete. */
export type LabConnectFailure =
  | Extract<
      HandshakeFailure,
      { readonly kind: "http-status" | "tls" | "timeout" | "aborted" | "network" }
    >
  /**
   * The server answered the upgrade, selecting `selected` (absent: none), and
   * the runtime refused that selection itself, as `ws` does a token not offered
   * or a missing one: the server did answer, which a test may be asserting.
   */
  | { readonly kind: "subprotocol"; readonly selected?: string };

const positive = (name: string, value: number) => {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return value;
};

/**
 * Opens a Lab connection: whatever subprotocol the server selects, or none, is
 * kept in `protocol` rather than refused, so that a test can tell. Expected
 * failures of the handshake resolve; a malformed option throws a `TypeError`.
 */
export function connectLab(
  options: ConnectLabOptions,
): Promise<Result<LabConnection, LabConnectFailure>> {
  const {
    url,
    client,
    protocols,
    open,
    clock = systemClock,
    scheduler = systemScheduler,
    ids = uuidIds,
    signal,
    onFrame,
  } = options;
  if (onFrame !== undefined && typeof onFrame !== "function") {
    throw new TypeError("onFrame must be a function");
  }
  if (typeof url !== "string") throw new TypeError("url must be a string");
  if (!Array.isArray(protocols) || !protocols.every((token) => typeof token === "string")) {
    throw new TypeError("protocols must be an array of strings");
  }
  if (open?.headers !== undefined && client.capabilities?.headers !== true) {
    throw new TypeError("The client adapter cannot send headers");
  }
  if (open?.tls !== undefined && client.capabilities?.tls !== true) {
    throw new TypeError("The client adapter cannot use TLS material");
  }
  const handshakeTimeoutMs = positive("handshakeTimeoutMs", options.handshakeTimeoutMs ?? 30_000);
  const maxFrameBytes = positive(
    "maxFrameBytes",
    options.limits?.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES,
  );
  // Checked before any I/O, like the frame bound.
  checkCaptureLimits(options.limits);
  if (signal?.aborted) return Promise.resolve({ ok: false, error: { kind: "aborted" } });
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: Result<LabConnection, LabConnectFailure>) => {
      settled = true;
      unschedule();
      signal?.removeEventListener("abort", onAbort);
      resolve(result);
    };
    const done = (outcome: ClientOutcome): void => {
      if (settled) {
        if (outcome.kind === "open") outcome.socket.close(1000);
        return;
      }
      switch (outcome.kind) {
        case "open": {
          const ports = { clock, scheduler, ids, closeBoundMs: handshakeTimeoutMs };
          return finish({
            ok: true,
            value: labConnection(
              outcome.socket,
              outcome.socket.protocol,
              ports,
              options.limits,
              onFrame && ((frame) => onFrame(frame)),
            ),
          });
        }
        case "http-status":
          return finish({ ok: false, error: { kind: "http-status", status: outcome.status } });
        case "tls":
          return finish({ ok: false, error: { kind: "tls", reason: outcome.reason } });
        case "upgraded":
          return finish({
            ok: false,
            error: {
              kind: "subprotocol",
              ...(outcome.selected === undefined ? {} : { selected: outcome.selected }),
            },
          });
        default:
          return finish({ ok: false, error: networkFailure(outcome) });
      }
    };
    let abort: (() => void) | undefined;
    const stop = (error: LabConnectFailure) => {
      if (settled) return;
      abort?.();
      finish({ ok: false, error });
    };
    const onAbort = () => stop({ kind: "aborted" });
    const unschedule = scheduler.schedule(handshakeTimeoutMs, () => stop({ kind: "timeout" }));
    try {
      abort = client.open(url, protocols, { maxFrameBytes }, done, open);
    } catch {
      if (!settled) finish({ ok: false, error: { kind: "network" } });
    }
    if (!settled) signal?.addEventListener("abort", onAbort);
  });
}
