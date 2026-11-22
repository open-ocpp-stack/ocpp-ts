// The prototype payload names stay exported as aliases of the generated types.
import type {
  BootNotification16Request,
  BootNotification16Response,
  BootNotification2xRequest,
  BootNotification2xResponse,
  NotifyPeriodicEventStream,
  Reset16Request,
  Reset16Response,
  Reset2xRequest,
  Reset2xResponse,
} from "../src/model/index.js";
import type * as v16 from "../src/model/v16.js";
import type * as v201 from "../src/model/v201.js";
import type * as v21 from "../src/model/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type Mutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

export type Boot16 = Expect<Equal<BootNotification16Request, v16.BootNotificationRequest>>;
export type Boot16Response = Expect<
  Equal<BootNotification16Response, v16.BootNotificationResponse>
>;
export type Reset16 = Expect<Equal<Reset16Request, v16.ResetRequest>>;
export type Reset16Response_ = Expect<Equal<Reset16Response, v16.ResetResponse>>;
export type Boot2x = Expect<Equal<BootNotification2xRequest, v201.BootNotificationRequest>>;
export type Boot2xResponse = Expect<
  Equal<BootNotification2xResponse, v201.BootNotificationResponse>
>;
export type Reset2xResponse_ = Expect<Equal<Reset2xResponse, v201.ResetResponse>>;
export type Reset201 = Expect<Equal<Reset2xRequest<"2.0.1">, v201.ResetRequest>>;
export type Reset21 = Expect<Equal<Reset2xRequest<"2.1">, v21.ResetRequest>>;
// The prototype stream keeps a non-empty data tuple: it is narrower than the
// generated type, which leaves minItems to validation.
export type StreamNarrower = Expect<
  Equal<[NotifyPeriodicEventStream] extends [v21.NotifyPeriodicEventStream] ? true : false, true>
>;
export type StreamNotWider = Expect<
  Equal<[v21.NotifyPeriodicEventStream] extends [NotifyPeriodicEventStream] ? true : false, false>
>;

// 2.0.1 and 2.1 only differ by validation-only keywords for these payloads.
export type BootRequest2x = Expect<
  Mutual<v201.BootNotificationRequest, v21.BootNotificationRequest>
>;
export type BootResponse2x = Expect<
  Mutual<v201.BootNotificationResponse, v21.BootNotificationResponse>
>;
export type ResetResponse2x = Expect<Mutual<v201.ResetResponse, v21.ResetResponse>>;
