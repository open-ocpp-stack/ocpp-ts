// The transport SPI (ADR 0019): what a transport of this project that lives in
// another package, the SOAP one, needs to open sessions. Not an application API.
import type { Role } from "../model/index.js";
import { createSoapEndpoint, defineBindingOffer, endpointInternals } from "./endpoint.js";
import type { Endpoint, SessionOf, SoapOffers } from "./endpoint.js";
import type { Initiator } from "./events.js";
import type { Channel } from "./messages.js";
import { drainSession, openSession } from "./session.js";
import type { NegotiatedSession } from "./session.js";

export { createSoapEndpoint, defineBindingOffer };
export type { BindingOfferOptions, SoapOfferOf } from "./endpoint.js";
export type { BindingCheck, BindingDiagnostic, PayloadTarget } from "../validation/extensions.js";
// One entry point for a transport: the error the engine recognizes, the
// runtime's timers (delays past 2^31 - 1 ms included), and the bounded reading
// of an HTTP body the Lab uses too.
export { NotTransmittedError, PayloadRefusedError, systemScheduler } from "./ports.js";
export { discardBody, readBoundedBody } from "../transports/http-body.js";
export type { BodyRead } from "../transports/http-body.js";
export type {
  AsideMessage,
  Channel,
  ChannelListener,
  EncodedMessage,
  InboundMessage,
  MessageEnvelope,
  MessageHead,
  OutboundMessage,
  ReceivedFrame,
  RefusedMessage,
  TextHead,
} from "./messages.js";
export type { Initiator } from "./events.js";

/** How a logical connection ended, as `logical-connection-closed` tells it. */
export type LogicalEnd = "closed" | "expired";

export interface LogicalSessionOptions {
  /** The station, as the transport authenticated and authorized it. */
  readonly identity: string;
  /** The messages of the session, which the transport carries. */
  readonly channel: Channel;
  /** Which side ended it, read once when it ends. */
  readonly initiator: () => Initiator;
  /** Why it ended, read once when it ends. */
  readonly reason: () => LogicalEnd;
}

export interface LogicalSession<E extends Endpoint<Role, SoapOffers>> {
  readonly session: SessionOf<E>;
  /** The id its events carry. */
  readonly connectionId: string;
}

/**
 * Opens the session of a logical connection, which no socket backs, on the one
 * offer of a SOAP endpoint: told as `logical-connection-opened`, then
 * `session-opened`, and, once the channel closes, `session-ended`, then
 * `logical-connection-closed`. The identity is kept as given: OCPP 1.6 gives no
 * case rule, and a SOAP endpoint keys its stations case-sensitively (ADR 0019).
 *
 * @throws TypeError when `endpoint` is not a SOAP endpoint of `role`; and what
 * the session throws when it fails to open, after its end was told.
 */
export function openLogicalSession<const E extends Endpoint<Role, SoapOffers>>(
  endpoint: E,
  role: E["role"],
  options: LogicalSessionOptions,
): LogicalSession<E> {
  const internals = endpointInternals(endpoint, role, "soap");
  const { identity, channel, initiator, reason } = options;
  const [offer] = internals.offers;
  const { events, historyOf, orphansOf } = internals;
  const connectionId = events.connectionId();
  const of = { connectionId, identity };
  events.report({ type: "logical-connection-opened", ...of });
  const { history, release } = historyOf(identity);
  let ending: Initiator = "network";
  const session = openSession({
    offer: offer!,
    binding: "soap",
    role,
    clock: internals.clock,
    scheduler: internals.scheduler,
    ids: internals.ids,
    limits: internals.limits,
    observation: internals.observation,
    deadlines: internals.deadlines,
    history,
    ended: release,
    told: () =>
      events.report({
        type: "logical-connection-closed",
        ...of,
        initiator: ending,
        reason: reason(),
      }),
    middleware: internals.middleware,
    handlers: internals.handlers,
    orphans: orphansOf(identity),
    identity,
    channel,
    endpoint: {
      events,
      connectionId,
      initiator: () => (ending = initiator()),
    },
  });
  return { session: session as unknown as SessionOf<E>, connectionId };
}

/** Waits for what the session has in flight, as a closing transport does. */
export function drainLogicalSession(session: NegotiatedSession): Promise<void> {
  return drainSession(session);
}
