// One attempt of a station to open a WebSocket (ADR 0016): the handshake, under
// its timeout, then the connection and its session. The connector of
// `connect.ts` makes each attempt through it.
import type { Result } from "../../model/index.js";
import type { OfferInternals } from "../../rpc/actions.js";
import type { EndpointInternals } from "../../rpc/endpoint.js";
import type { HandshakeFailure } from "../../rpc/handshake.js";
import { DEFAULT_MAX_BUFFERED_BYTES, DEFAULT_MAX_FRAME_BYTES } from "./core/bridge.js";
import type { SocketLimits } from "./core/bridge.js";
import { networkFailure } from "./core/client.js";
import type { ClientAdapter, ClientOpenOptions, ClientOutcome } from "./core/client.js";
import { checkSelected } from "./core/subprotocol.js";
import { openConnection } from "./open.js";
import type { OnSession, OpenConnection, Opening } from "./open.js";
import { openOptions } from "./security.js";
import type { SecurityPlan, WebSocketConfigurationError } from "./security.js";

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
  /** What the handshake authenticates with, asked of its providers at each attempt. */
  readonly security?: SecurityPlan | undefined;
  /** Aborts the handshake: the attempt resolves `aborted`. */
  readonly signal?: AbortSignal | undefined;
  /** The id of the last connection of the connector, which its connection may not have. */
  readonly past?: ReadonlySet<string> | undefined;
  /** Told of the connection before its events (see `openConnection`). */
  readonly opening?: Opening | undefined;
  /** Called with the session of the connection, before its first frame. */
  readonly onSession?: OnSession | undefined;
}

/**
 * Makes one handshake to `target` and opens the connection it gives, or
 * resolves the `HandshakeFailure` that stopped it: no session opens then.
 * With `security`, its providers are asked first, under the handshake
 * timeout: one that fails resolves its `WebSocketConfigurationError`.
 *
 * Rejects with what the ids of the endpoint, or the opening of the session,
 * or `onSession`, throw (see `openConnection`).
 */
export function attemptConnection(
  endpoint: EndpointInternals,
  attempt: Attempt,
): Promise<Result<OpenConnection, HandshakeFailure | WebSocketConfigurationError>> {
  const {
    client,
    target,
    offers,
    protocols,
    identity,
    socketLimits,
    handshakeTimeoutMs,
    security,
    signal,
    past,
    opening,
    onSession,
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
          return fail(networkFailure(outcome));
        case "tls":
          return fail({ kind: "tls", reason: outcome.reason });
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
              onSession,
            });
          } catch (error) {
            // The ids of the endpoint failed, the session failed to open and
            // was ended (#253), or `onSession` failed: in each case the socket was closed with 1011.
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
    const open = (options?: ClientOpenOptions): void => {
      try {
        abort = client.open(
          target,
          protocols,
          {
            maxFrameBytes: socketLimits.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES,
            maxBufferedBytes: socketLimits.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES,
          },
          done,
          options,
        );
      } catch {
        // A client adapter that throws opened nothing: what it says is not kept.
        if (settled) return;
        settled = true;
        cancel();
        fail({ kind: "network" });
      }
    };
    if (security === undefined) open();
    else {
      void openOptions(security).then((options) => {
        if (settled) return;
        if (options.ok) return open(options.value);
        settled = true;
        cancel();
        resolve(options);
      });
    }
    // An adapter may have settled the handshake already: no listener is left then.
    if (!settled) signal?.addEventListener("abort", onAbort);
  });
}
