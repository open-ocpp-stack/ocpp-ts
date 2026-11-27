// One attempt of a station to open a WebSocket (ADR 0016): the handshake, under
// its timeout, then the connection and its session. The connector of
// `connect.ts` makes each attempt through it.
import type { Result } from "../../model/index.js";
import type { OfferInternals } from "../../rpc/actions.js";
import type { EndpointInternals } from "../../rpc/endpoint.js";
import type { HandshakeFailure } from "../../rpc/handshake.js";
import { DEFAULT_MAX_FRAME_BYTES } from "./core/bridge.js";
import type { SocketLimits } from "./core/bridge.js";
import type { ClientAdapter, ClientOutcome } from "./core/client.js";
import { checkSelected } from "./core/subprotocol.js";
import { openConnection } from "./open.js";
import type { OpenConnection, Opening } from "./open.js";

// Implementation policy, as in `listen.ts`: OCPP names no close code.
const NO_SUBPROTOCOL = 1002;

/** What one attempt needs, its URL and identity already checked. */
export interface Attempt {
  readonly client: ClientAdapter;
  /** The URL of the identity. */
  readonly target: string;
  readonly offers: readonly OfferInternals[];
  /** The subprotocol of each offer, in their order. */
  readonly protocols: readonly string[];
  readonly identity: string;
  readonly socketLimits: SocketLimits;
  readonly handshakeTimeoutMs: number;
  /** Aborts the handshake: the attempt resolves `aborted`. */
  readonly signal?: AbortSignal | undefined;
  /** The ids of the past connections of the connector, which its connection may not have. */
  readonly past?: ReadonlySet<string> | undefined;
  /** Told of the connection before its events (see `openConnection`). */
  readonly opening?: Opening | undefined;
}

/**
 * Makes one handshake to `target` and opens the connection it gives, or
 * resolves the `HandshakeFailure` that stopped it: no session opens then.
 *
 * Rejects with what the ids of the endpoint throw (see `openConnection`).
 */
export function attemptConnection(
  endpoint: EndpointInternals,
  attempt: Attempt,
): Promise<Result<OpenConnection, HandshakeFailure>> {
  const {
    client,
    target,
    offers,
    protocols,
    identity,
    socketLimits,
    handshakeTimeoutMs,
    signal,
    past,
    opening,
  } = attempt;
  if (signal?.aborted) return Promise.resolve({ ok: false, error: { kind: "aborted" } });
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error: HandshakeFailure): void => resolve({ ok: false, error });
    const done = (outcome: ClientOutcome): void => {
      if (settled) {
        if (outcome.kind === "open") outcome.socket.close(1000);
        return;
      }
      settled = true;
      cancel();
      switch (outcome.kind) {
        case "http-status":
          return fail({ kind: "http-status", status: outcome.status });
        case "network":
          return fail({ kind: "network" });
        case "upgraded": {
          const checked = checkSelected(outcome.selected, offers);
          return fail(checked.ok ? { kind: "network" } : checked.error);
        }
        case "open": {
          const { socket } = outcome;
          const checked = checkSelected(socket.protocol, offers);
          if (!checked.ok) {
            socket.close(NO_SUBPROTOCOL);
            return fail(checked.error);
          }
          const offer = checked.value;
          let opened: OpenConnection;
          try {
            opened = openConnection(endpoint, {
              role: "station",
              offer,
              socket,
              identity,
              limits: socketLimits,
              // The bound of its closing handshake is that of its opening one.
              closeBoundMs: handshakeTimeoutMs,
              past,
              opening,
            });
          } catch (error) {
            // The ids of the endpoint failed: it closed the socket.
            return reject(error);
          }
          return resolve({ ok: true, value: opened });
        }
      }
    };
    // Set once `client.open` returns; when it throws, the timer is cancelled.
    let abort: (() => void) | undefined;
    // Ends the handshake before the runtime did: the late socket closes in `done`.
    const stop = (error: HandshakeFailure): void => {
      if (settled) return;
      settled = true;
      cancel();
      abort?.();
      fail(error);
    };
    const onAbort = (): void => stop({ kind: "aborted" });
    const unschedule = endpoint.scheduler.schedule(handshakeTimeoutMs, () =>
      stop({ kind: "timeout" }),
    );
    const cancel = (): void => {
      unschedule();
      signal?.removeEventListener("abort", onAbort);
    };
    try {
      abort = client.open(
        target,
        protocols,
        { maxFrameBytes: socketLimits.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES },
        done,
      );
    } catch {
      // A client adapter that throws opened nothing: what it says is not kept.
      if (settled) return;
      settled = true;
      cancel();
      fail({ kind: "network" });
    }
    // An adapter may have settled the handshake already: no listener is left then.
    if (!settled) signal?.addEventListener("abort", onAbort);
  });
}
