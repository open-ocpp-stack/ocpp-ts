// A session whose handlers are under test, on a virtual time.
import { expect } from "vite-plus/test";
import { onCall, onEvent, onSend } from "../src/index.js";
import type {
  Clock,
  HandlerLimits,
  InboundOutcome,
  QueueLimits,
  Role,
  Scheduler,
  SessionEvent,
} from "../src/index.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import { createVirtualTime } from "../src/testing/index.js";
import { openPeer, reported, untyped } from "./session-peer.js";

export const editions = ["1.6", "2.0.1", "2.1"] as const;
export type Edition = (typeof editions)[number];
export const sides = editions.flatMap((version) =>
  (["station", "csms"] as const).map((role) => [version, role] as const),
);

export const at = "2026-01-01T00:00:00.000Z";
export const stream = "NotifyPeriodicEventStream";
export const streamed = { id: 0, pending: 0, basetime: at, data: [{ t: 0, v: "1" }] };
export const error = (code: string, id = "a-1", description = "", details = {}) =>
  [4, id, code, description, details] as const;
export const fault = (reason: string, action: string, messageId = "a-1") =>
  ({ type: "handler-error", reason, messageId, action }) as const;
/** The same for an object that the validator refuses as a response, with its failure. */
export const invalid = (reason: string, action: string, messageId = "a-1") => ({
  ...fault(reason, action, messageId),
  failure: expect.objectContaining({ action, kind: "response" }),
});

type Next = () => Promise<InboundOutcome>;

const types = [
  "handler-error",
  "invalid-payload",
  "overload",
  "receive-error",
  "refused-frame",
  "write-failure",
] as const satisfies readonly SessionEvent["type"][];

export function openHandlers(
  version: Edition,
  role: Role,
  options: {
    readonly offer?: OfferInternals;
    readonly clock?: Clock;
    readonly scheduler?: Scheduler;
    readonly middleware?: readonly ((context: never, next: Next) => unknown)[];
    readonly handlers?: HandlerLimits;
    readonly limits?: Partial<QueueLimits>;
    /** What a write does, once its text is recorded. */
    readonly wrote?: () => void;
  } = {},
) {
  const time = createVirtualTime({ start: new Date(at) });
  const raws: string[] = [];
  const faults: ReturnType<typeof reported>[] = [];
  const { session, listener } = openPeer(
    version,
    role,
    async (raw) => {
      raws.push(raw);
      options.wrote?.();
    },
    { clock: time.clock, scheduler: time.scheduler, ...options } as Parameters<
      typeof openPeer<Edition, Role>
    >[3],
  );
  for (const type of types) onEvent(session, type, (event) => void faults.push(reported(event)));
  /** A CALL that the role receives, and its response. */
  const [action, request, response] =
    role === "csms"
      ? (["Heartbeat", {}, { currentTime: at }] as const)
      : ([
          "Reset",
          { type: version === "1.6" ? "Soft" : "Immediate" },
          { status: "Accepted" },
        ] as const);
  return {
    time,
    session,
    action,
    response,
    raws,
    faults,
    written: () => raws.map((raw) => JSON.parse(raw) as unknown),
    /** Gives a frame to the session, and returns before its handling ends. */
    give: (frame: unknown) => listener.message(JSON.stringify(frame)),
    receive: async (frame: unknown) => {
      listener.message(JSON.stringify(frame));
      await time.advance(0);
    },
    /** Ends the connection, on the stack of the caller. */
    disconnect: () => listener.closed(),
    frame: (id = "a-1") => [2, id, action, request] as const,
    handle: (handler: (request: never, context: never) => unknown, name: string = action) =>
      untyped(onCall, session, name, handler) as () => void,
    handleSend: (handler: (request: never, context: never) => unknown) =>
      untyped(onSend, session, stream, handler),
  };
}
