import type { SendAction, SendPayloadOf } from "../src/model/index.js";
import type * as v21 from "../src/model/generated/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

export type Stream21 = Expect<
  Equal<SendPayloadOf<"2.1", "NotifyPeriodicEventStream">, v21.NotifyPeriodicEventStream>
>;
// Every SEND action of 2.1 has a payload type.
export type EverySend21 = Expect<
  Equal<[SendPayloadOf<"2.1", SendAction<"2.1">>] extends [never] ? true : false, false>
>;
// Versions without SEND have no SEND payload at all.
export type NoSend12 = Expect<Equal<SendPayloadOf<"1.2", SendAction<"1.2">>, never>>;
export type NoSend15 = Expect<Equal<SendPayloadOf<"1.5", SendAction<"1.5">>, never>>;
export type NoSend16 = Expect<Equal<SendPayloadOf<"1.6", SendAction<"1.6">>, never>>;
export type NoSend201 = Expect<Equal<SendPayloadOf<"2.0.1", SendAction<"2.0.1">>, never>>;

export const stream21: SendPayloadOf<"2.1", "NotifyPeriodicEventStream"> = {
  id: 0,
  pending: 0,
  basetime: "2026-01-01T00:00:00Z",
  data: [{ t: 0, v: "1" }],
};
export const streamWrongBasetime: SendPayloadOf<"2.1", "NotifyPeriodicEventStream"> = {
  id: 0,
  pending: 0,
  // @ts-expect-error basetime is a date-time string
  basetime: 0,
  data: [{ t: 0, v: "1" }],
};

// @ts-expect-error BootNotification is a CALL, not a SEND
export type CallAsSend = SendPayloadOf<"2.1", "BootNotification">;
// @ts-expect-error OCPP 1.2 has no SEND message
export type Send12 = SendPayloadOf<"1.2", "NotifyPeriodicEventStream">;
// @ts-expect-error OCPP 1.5 has no SEND message
export type Send15 = SendPayloadOf<"1.5", "NotifyPeriodicEventStream">;
// @ts-expect-error OCPP 1.6 has no SEND message
export type Send16 = SendPayloadOf<"1.6", "NotifyPeriodicEventStream">;
// @ts-expect-error OCPP 2.0.1 has no SEND message
export type Send201 = SendPayloadOf<"2.0.1", "NotifyPeriodicEventStream">;
// @ts-expect-error OCPP 2.0 is not a supported version
export type UnsupportedVersion = SendPayloadOf<"2.0", "NotifyPeriodicEventStream">;
export const bootAsStream: SendPayloadOf<"2.1", "NotifyPeriodicEventStream"> = {
  // @ts-expect-error a BootNotification request is not a stream payload
  reason: "PowerUp",
};
