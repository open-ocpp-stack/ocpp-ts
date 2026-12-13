// Compiled by `check`, not run. The events of an endpoint: its own, and those of
// its sessions with the connection they came from (ADR 0016).
import { createCsms, createStation, defineOffer, onEvent } from "../src/index.js";
import type {
  EndpointEvent,
  HandshakeFailure,
  NegotiatedSession,
  SessionEvent,
} from "../src/index.js";
import type { EndpointEvent as RpcEndpointEvent } from "../src/rpc/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas21 } from "../src/validation/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type EventOf<T extends EndpointEvent["type"]> = Extract<EndpointEvent, { type: T }>;

export type SameUnion = Expect<Equal<EndpointEvent, RpcEndpointEvent>>;
type ConnectionType =
  | "handshake-rejected"
  | "connection-opened"
  | "connection-closed"
  | "logical-connection-opened"
  | "logical-connection-closed"
  | "reconnect-scheduled"
  | "limit";
export type Types = Expect<
  Equal<
    EndpointEvent["type"],
    SessionEvent["type"] | "session-opened" | "session-ended" | ConnectionType
  >
>;
export type LogicalOpenedKeys = Expect<
  Equal<
    keyof EventOf<"logical-connection-opened">,
    "type" | "sequence" | "endpointSequence" | "at" | "connectionId" | "identity"
  >
>;
export type LogicalClosedKeys = Expect<
  Equal<
    keyof EventOf<"logical-connection-closed">,
    | "type"
    | "sequence"
    | "endpointSequence"
    | "at"
    | "connectionId"
    | "identity"
    | "initiator"
    | "reason"
  >
>;
export type RejectedKeys = Expect<
  Equal<
    keyof EventOf<"handshake-rejected">,
    "type" | "sequence" | "endpointSequence" | "at" | "failure" | "identity"
  >
>;
export type RejectedFailure = Expect<
  Equal<EventOf<"handshake-rejected">["failure"], HandshakeFailure>
>;
export type ConnectionOpenedKeys = Expect<
  Equal<
    keyof EventOf<"connection-opened">,
    "type" | "sequence" | "endpointSequence" | "at" | "connectionId" | "identity" | "compression"
  >
>;
export type ConnectionOpenedCompression = Expect<
  Equal<EventOf<"connection-opened">["compression"], "permessage-deflate" | "none" | "unknown">
>;
export type ConnectionClosedKeys = Expect<
  Equal<
    keyof EventOf<"connection-closed">,
    | "type"
    | "sequence"
    | "endpointSequence"
    | "at"
    | "connectionId"
    | "identity"
    | "code"
    | "clean"
    | "initiator"
  >
>;
// One initiator, for the end of a session and of a connection.
export type OneInitiator = Expect<
  Equal<EventOf<"connection-closed">["initiator"], EventOf<"session-ended">["initiator"]>
>;
export type ReconnectKeys = Expect<
  Equal<
    keyof EventOf<"reconnect-scheduled">,
    "type" | "sequence" | "endpointSequence" | "at" | "attempt" | "delay" | "identity"
  >
>;
export type LimitKeys = Expect<
  Equal<
    keyof EventOf<"limit">,
    "type" | "sequence" | "endpointSequence" | "at" | "bound" | "connectionId" | "identity"
  >
>;
export type LimitBounds = Expect<
  Equal<
    EventOf<"limit">["bound"],
    "frame-bytes" | "binary-frame" | "write" | "handshakes" | "connections" | "kept"
  >
>;
export type OpenedKeys = Expect<
  Equal<
    keyof EventOf<"session-opened">,
    "type" | "sequence" | "endpointSequence" | "at" | "connectionId" | "identity"
  >
>;
export type EndedKeys = Expect<
  Equal<
    keyof EventOf<"session-ended">,
    "type" | "sequence" | "endpointSequence" | "at" | "connectionId" | "identity" | "initiator"
  >
>;
export type Initiators = Expect<
  Equal<EventOf<"session-ended">["initiator"], "local" | "peer" | "network" | "limit">
>;
export type ForwardedFrameKeys = Expect<
  Equal<
    keyof EventOf<"frame">,
    | "type"
    | "direction"
    | "messageType"
    | "messageId"
    | "sequence"
    | "endpointSequence"
    | "at"
    | "connectionId"
    | "identity"
  >
>;
// Each event of a session reaches its endpoint whole, with its connection.
export type Forwarded = Expect<
  Equal<
    Exclude<EndpointEvent, EventOf<"session-opened" | "session-ended" | ConnectionType>>,
    SessionEvent & { readonly connectionId: string; readonly identity: string } & {
      readonly endpointSequence: number;
    }
  >
>;
// Every event of an endpoint is numbered among them all, besides its `sequence`.
export type EndpointSequence = Expect<Equal<EndpointEvent["endpointSequence"], number>>;
export type EveryEventNumbered = Expect<
  Equal<Exclude<EndpointEvent, { readonly endpointSequence: number }>, never>
>;
// An event of a session is numbered only in its session.
export type SessionNotNumbered = Expect<
  Equal<"endpointSequence" extends keyof SessionEvent ? true : false, false>
>;

const station = createStation({
  offers: [defineOffer({ version: "1.6", binding: "json", schemas: schemas16 })],
});
const csms = createCsms({
  offers: [defineOffer({ version: "2.1", binding: "json", schemas: schemas21 })],
});
declare const session: NegotiatedSession;

const unsubscribe: () => void = onEvent(station, "session-opened", (opened) => {
  const type: "session-opened" = opened.type;
  const strings: readonly string[] = [opened.at, opened.connectionId, opened.identity];
  const sequence: number = opened.sequence;
  void [type, strings, sequence];
  // @ts-expect-error A session-opened event is of no message.
  void opened.messageId;
});
unsubscribe();
onEvent(csms, "session-ended", ({ initiator, connectionId, identity }) => {
  const known: "local" | "peer" | "network" | "limit" = initiator;
  const strings: readonly string[] = [connectionId, identity];
  void [known, strings];
  // @ts-expect-error An initiator is local, peer, network or limit, never derived from a cause.
  const closed: "closed" = initiator;
  void closed;
});
onEvent(csms, "frame", ({ connectionId, identity, direction, messageType, messageId }) => {
  const strings: readonly string[] = [connectionId, identity, messageId];
  const way: "incoming" | "outgoing" = direction;
  const type: 2 | 3 | 4 | 5 | 6 = messageType;
  void [strings, way, type];
});
onEvent(station, "overload", ({ bound, connectionId }) => {
  void [bound, connectionId];
});
onEvent(station, "queue-full", ({ bound, connectionId, identity, endpointSequence }) => {
  const which: "messages" | "bytes" = bound;
  void [which, connectionId, identity, endpointSequence];
});

onEvent(csms, "handshake-rejected", ({ failure, identity, sequence }) => {
  const kind: HandshakeFailure["kind"] = failure.kind;
  const named: string | undefined = identity;
  void [kind, named, sequence];
});
onEvent(csms, "handshake-rejected", (rejected) => {
  // @ts-expect-error A refused handshake opened no connection.
  void rejected.connectionId;
});
onEvent(csms, "connection-closed", ({ code, clean, initiator, connectionId, identity }) => {
  const values: [number, boolean, string, string] = [code, clean, connectionId, identity];
  const known: "local" | "peer" | "network" | "limit" = initiator;
  void [values, known];
  // @ts-expect-error An initiator is local, peer, network or limit.
  const timeout: "timeout" = initiator;
  void timeout;
});
onEvent(station, "limit", ({ bound, connectionId, identity }) => {
  const known: "frame-bytes" | "binary-frame" | "write" | "handshakes" | "connections" | "kept" =
    bound;
  // Known only when a connection was open.
  const maybe: readonly (string | undefined)[] = [connectionId, identity];
  void [known, maybe];
  // @ts-expect-error The connection of a limit may be unknown.
  const id: string = connectionId;
  void id;
});
onEvent(station, "reconnect-scheduled", (scheduled) => {
  const numbers: readonly number[] = [scheduled.attempt, scheduled.delay, scheduled.sequence];
  const identity: string = scheduled.identity;
  void [numbers, identity];
  // @ts-expect-error A connector waits between connections: it names none.
  void scheduled.connectionId;
});

onEvent(session, "frame", (frame) => {
  // @ts-expect-error The event of a session does not name its connection.
  void frame.connectionId;
});
onEvent(session, "frame", (frame) => {
  // @ts-expect-error The event of a session is numbered only in its session.
  void frame.endpointSequence;
});
onEvent(csms, "frame", ({ sequence, endpointSequence }) => {
  const numbers: readonly number[] = [sequence, endpointSequence];
  void numbers;
});
onEvent(csms, "connection-opened", (opened) => {
  // @ts-expect-error An endpointSequence is a number.
  const text: string = opened.endpointSequence;
  void text;
});
export function compressionOfEvent(event: EndpointEvent): string | undefined {
  if (event.type !== "connection-opened") return undefined;
  const compression: "permessage-deflate" | "none" | "unknown" = event.compression;
  return compression;
}
onEvent(csms, "connection-opened", (opened) => {
  // @ts-expect-error compressionParameters is not reported
  void opened.compressionParameters;
});
onEvent(csms, "connection-closed", (closed) => {
  // @ts-expect-error compression is not on connection-closed
  void closed.compression;
});
// @ts-expect-error A session has no session-opened event: its endpoint has.
onEvent(session, "session-opened", () => {});
// @ts-expect-error An endpoint has no such event.
onEvent(station, "connection-lost", () => {});
// @ts-expect-error An endpoint has no such event.
onEvent(csms, "session-closed", () => {});
// @ts-expect-error An offer is neither a session nor an endpoint.
onEvent(defineOffer({ version: "1.6", binding: "json", schemas: schemas16 }), "frame", () => {});
