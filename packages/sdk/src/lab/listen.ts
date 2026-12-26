// The CSMS side of the Lab: each station that connects gets a raw connection,
// with no endpoint, identity check or session behind it.
import { systemClock, systemScheduler, uuidIds } from "../rpc/ports.js";
import type { Clock, IdGenerator, Scheduler } from "../rpc/ports.js";
import { DEFAULT_MAX_FRAME_BYTES } from "../transports/websocket/core/bridge.js";
import type { ServerAdapter } from "../transports/websocket/core/server.js";
import type { ConnectionInfo } from "../transports/websocket/core/socket.js";
import { checkCaptureLimits, labConnection } from "./connection.js";
import type { LabCaptureLimits, LabConnection, LabFrame } from "./connection.js";

/** What to answer a request to upgrade. */
export type LabUpgradeAnswer =
  /** Completes the handshake selecting `protocol`, or none when it is absent. */
  | { readonly accept: true; readonly protocol?: string }
  /** Refuses with an HTTP status, as a CSMS under test would not. */
  | { readonly accept: false; readonly status: number };

export interface LabUpgrade {
  readonly connection: ConnectionInfo;
  /** The subprotocols the station offered, in its order. */
  readonly protocols: readonly string[];
}

export interface ListenLabOptions {
  readonly server: ServerAdapter;
  /**
   * Decides each upgrade. Default: accept, selecting the first subprotocol
   * offered, or none. Any token may be selected, offered or not: the runtime,
   * not the Lab, decides whether the handshake still completes.
   */
  readonly upgrade?: (request: LabUpgrade) => LabUpgradeAnswer;
  /**
   * Each accepted connection, once its socket is open. A throw, or a rejection
   * of what it returns, closes that connection with 1011 and is given to
   * `onError`: it never reaches the host's event loop nor another connection.
   */
  readonly onConnection: (connection: LabConnection, info: ConnectionInfo) => unknown;
  /** An error of `onConnection`, with the connection it closed. Default: none kept. */
  readonly onError?: (error: unknown, connection: LabConnection) => void;
  /**
   * Each frame of each connection, sent or received, once and in the order of
   * its `sequence`, even one the capture does not keep. It observes: what it
   * throws, or a rejection of what it returns, goes nowhere, not to `onError`.
   */
  readonly onFrame?: (frame: LabFrame, connection: LabConnection, info: ConnectionInfo) => unknown;
  readonly limits?: LabCaptureLimits & { readonly maxFrameBytes?: number };
  /** Milliseconds a closing handshake may take: default 10,000. */
  readonly closeTimeoutMs?: number;
  readonly clock?: Clock;
  readonly scheduler?: Scheduler;
  readonly ids?: IdGenerator;
}

const positive = (name: string, value: number) => {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return value;
};

const isStatus = (status: unknown): status is number =>
  Number.isSafeInteger(status) && (status as number) >= 400 && (status as number) <= 599;

const firstOffered = ({ protocols }: LabUpgrade): LabUpgradeAnswer =>
  protocols[0] === undefined ? { accept: true } : { accept: true, protocol: protocols[0] };

/**
 * Listens for stations on `server` as a Lab: no identity is decoded, no security
 * profile applied, no subprotocol required. A malformed option throws a
 * `TypeError` before any I/O; an `upgrade` that throws, or answers anything but
 * an acceptance or a refusal with a status from 400 to 599, drops the connection
 * without an answer.
 *
 * @returns Stops listening; connections already open stay open.
 */
export function listenLab(options: ListenLabOptions): () => void {
  const {
    server,
    upgrade = firstOffered,
    onConnection,
    clock = systemClock,
    scheduler = systemScheduler,
    ids = uuidIds,
  } = options;
  if (typeof onConnection !== "function") throw new TypeError("onConnection must be a function");
  if (typeof upgrade !== "function") throw new TypeError("upgrade must be a function");
  const { onError, onFrame } = options;
  if (onError !== undefined && typeof onError !== "function") {
    throw new TypeError("onError must be a function");
  }
  if (onFrame !== undefined && typeof onFrame !== "function") {
    throw new TypeError("onFrame must be a function");
  }
  const maxFrameBytes = positive(
    "maxFrameBytes",
    options.limits?.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES,
  );
  const closeBoundMs = positive("closeTimeoutMs", options.closeTimeoutMs ?? 10_000);
  checkCaptureLimits(options.limits);
  const ports = { clock, scheduler, ids, closeBoundMs };
  return server.listen(
    (request) => {
      // Thrown here, a programmer error would escape into the host's event
      // loop: an answer that is not one drops the connection instead.
      let answer: LabUpgradeAnswer;
      try {
        answer = upgrade({ connection: request.connection, protocols: request.protocols });
      } catch {
        return request.abort();
      }
      if (answer?.accept === false && isStatus(answer.status)) return request.refuse(answer.status);
      const protocol = answer?.accept === true ? answer.protocol : null;
      if (protocol === null || (protocol !== undefined && typeof protocol !== "string")) {
        return request.abort();
      }
      request.accept(protocol, (socket) => {
        if (socket === undefined) return;
        const connection = labConnection(
          socket,
          protocol ?? "",
          ports,
          options.limits,
          onFrame && ((frame, from) => onFrame(frame, from, socket.connection)),
        );
        const failed = (error: unknown) => {
          void connection.close(1011);
          try {
            onError?.(error, connection);
          } catch {
            // The handler of last resort has nobody left to tell.
          }
        };
        try {
          const returned: unknown = onConnection(connection, socket.connection);
          if (typeof (returned as PromiseLike<unknown> | undefined)?.then === "function") {
            Promise.resolve(returned).catch(failed);
          }
        } catch (error) {
          failed(error);
        }
      });
    },
    { maxFrameBytes },
  );
}
