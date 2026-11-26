// A session with the rules of its offer, over a transport that the test stands for.
import type { CapturedContent, Middleware, Role, SessionEvent } from "../src/index.js";
import { onCall, onEvent } from "../src/index.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import type { Edition } from "./rpc-integration-pair.js";
import { openPeer, untyped } from "./session-peer.js";

export type Json = Record<string, unknown>;

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

const eventTypes = [
  "compatibility",
  "handler-error",
  "invalid-payload",
  "overload",
  "receive-error",
  "refused-frame",
] as const satisfies readonly SessionEvent["type"][];
type CompatibilityEvent = Extract<SessionEvent, { type: "compatibility" }>;
type CapturedPayloads = Extract<CapturedContent, { type: "compatibility" }>;

export function open(
  offer: OfferInternals,
  {
    role = "csms",
    middleware = [],
    capturing = true,
  }: {
    role?: Role;
    middleware?: readonly Middleware[];
    /** Whether `captured` gets what the offer captures, instead of its own capture. */
    capturing?: boolean;
  } = {},
) {
  const written: unknown[] = [];
  /** The events and the calls of the handlers, in order. */
  const log: string[] = [];
  const events: CompatibilityEvent[] = [];
  /** What the capture of the offer gets, in order. */
  const captured: CapturedPayloads[] = [];
  const capture = (content: CapturedContent) => {
    if (content.type === "compatibility") captured.push(content);
  };
  const { session, listener } = openPeer(
    offer.version as Edition,
    role,
    async (raw) => {
      written.push(JSON.parse(raw));
    },
    { offer: (capturing ? { ...offer, capture } : offer) as never, middleware },
  );
  for (const type of eventTypes) {
    onEvent(session, type, (event) => {
      log.push(event.type);
      if (event.type === "compatibility") events.push(event);
    });
  }
  const receiveText = async (raw: string) => {
    listener.message(raw);
    await turn();
  };
  return {
    session,
    listener,
    written,
    log,
    events,
    captured,
    receiveText,
    receive: (action: string, payload: unknown, type: 2 | 6 = 2) =>
      receiveText(JSON.stringify([type, "a-1", action, payload])),
    /** The requests the handler gets. */
    handle(action: string, response: unknown | ((request: Json) => unknown)) {
      const requests: Json[] = [];
      untyped(onCall, session, action, (request: Json) => {
        log.push("handler");
        requests.push(request);
        return typeof response === "function"
          ? (response as (request: Json) => unknown)(request)
          : response;
      });
      return requests;
    },
  };
}
