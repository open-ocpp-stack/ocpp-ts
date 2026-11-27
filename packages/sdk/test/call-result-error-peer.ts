// A session and a peer that the test stands for, for the CALLRESULTERROR tests.
import { call, onCall, onEvent, submit } from "../src/index.js";
import type {
  CallOptions,
  CapturedContent,
  Operation,
  Result,
  Role,
  SessionEvent,
} from "../src/index.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { createVirtualTime } from "../src/testing/index.js";
import { at, editions, eventTypes } from "./rpc-integration-pair.js";
import type { Edition } from "./rpc-integration-pair.js";
import { offer21, offer16, offer201, openPeer, reported, untyped } from "./session-peer.js";

export const offers = { "1.6": offer16, "2.0.1": offer201, "2.1": offer21 };
export const roles = ["station", "csms"] as const;
export const everywhere = editions.flatMap((version) =>
  roles.map((role) => ({ version, role, answers: version === "2.1" })),
);
export const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** What each side sends, and its peer handles. */
export const exchanges = {
  station: () => ({ action: "Heartbeat", request: {}, response: { currentTime: at } }),
  csms: (version: Edition) => ({
    action: "Reset",
    request: { type: version === "1.6" ? "Soft" : "Immediate" },
    response: { status: "Accepted" },
  }),
};

/** An offer whose validator gives `response` for the responses it checks. */
export function offerAnswering(version: Edition, response: (action: string) => unknown) {
  const offer = offerInternals(offers[version] as typeof offer21);
  const validate = (...given: Parameters<typeof offer.validator.validate>) =>
    (given[1] === "response" ? response(given[0]) : undefined) ??
    offer.validator.validate(...given);
  return { ...offer, validator: { validate } } as never;
}

/** The offer of 2.1, which gives what it captures to `capture`. */
export const capturing = (capture: (content: CapturedContent) => void) =>
  ({ ...offerInternals(offer21), capture }) as never;

type Options = Omit<NonNullable<Parameters<typeof openPeer>[3]>, "clock" | "scheduler">;

export function open(
  version: Edition,
  role: Role,
  {
    write = async () => {},
    scheduling = () => {},
    ...options
  }: Options & {
    readonly write?: (frame: readonly unknown[]) => Promise<void>;
    /** Runs while the timer of a delay is being set. */
    readonly scheduling?: (delayMs: number) => void;
  } = {},
) {
  const time = createVirtualTime({ start: new Date(at) });
  const written: (readonly unknown[])[] = [];
  const all: SessionEvent[] = [];
  const { session, listener } = openPeer(
    version,
    role,
    (raw) => {
      const frame = JSON.parse(raw) as readonly unknown[];
      written.push(frame);
      return write(frame);
    },
    {
      ...options,
      clock: time.clock,
      scheduler: {
        schedule(delayMs, task) {
          scheduling(delayMs);
          return time.scheduler.schedule(delayMs, task);
        },
      },
    },
  );
  for (const type of [...eventTypes, "message-queued"] as const) {
    onEvent(session, type, (event) => void all.push(event));
  }
  const { action, request } = exchanges[role](version);
  return {
    session,
    listener,
    time,
    written,
    /** The frames written by type and id. */
    sent: (type: number) => written.filter((frame) => frame[0] === type),
    all,
    /** The events but those of the frames, and of the messages queued. */
    faults: () =>
      all.map(reported).filter(({ type }) => type !== "frame" && type !== "message-queued"),
    /** The events in short, frames included, but those of the messages queued. */
    trace: () =>
      all
        .filter(({ type }) => type !== "message-queued")
        .map((event) =>
          event.type === "frame" ? `${event.direction} ${event.messageType}` : event.type,
        ),
    receive: async (...frames: readonly unknown[]) => {
      for (const frame of frames) listener.message(JSON.stringify(frame));
      await turn();
    },
    submit: (options?: CallOptions) =>
      untyped(submit, session, action, request, options) as Operation<unknown>,
    call: () => untyped(call, session, action, request) as Promise<Result<unknown, unknown>>,
    handle: (handler: () => unknown, of = exchanges[role === "csms" ? "station" : "csms"]) =>
      untyped(onCall, session, of(version).action, handler),
  };
}
