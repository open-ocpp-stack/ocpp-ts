// The session payload types name their versions: a version without a session
// has no payload, instead of the 2.x one.
import type {
  BootNotification16Request,
  BootNotification16Response,
  BootNotification2xRequest,
  BootNotification2xResponse,
  Reset16Request,
  Reset16Response,
  Reset2xRequest,
  Reset2xResponse,
} from "../src/model/index.js";
import type { CallRequest, CallResponse } from "../src/rpc/session.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type Action = "BootNotification" | "Reset";

export type Request12 = Expect<Equal<CallRequest<"1.2", Action>, never>>;
export type Request15 = Expect<Equal<CallRequest<"1.5", Action>, never>>;
export type Response12 = Expect<Equal<CallResponse<"1.2", Action>, never>>;
export type Response15 = Expect<Equal<CallResponse<"1.5", Action>, never>>;

export type Boot16 = Expect<
  Equal<CallRequest<"1.6", "BootNotification">, BootNotification16Request>
>;
export type Boot16Response = Expect<
  Equal<CallResponse<"1.6", "BootNotification">, BootNotification16Response>
>;
export type Reset16 = Expect<Equal<CallRequest<"1.6", "Reset">, Reset16Request>>;
export type Reset16Response_ = Expect<Equal<CallResponse<"1.6", "Reset">, Reset16Response>>;
export type Boot201 = Expect<
  Equal<CallRequest<"2.0.1", "BootNotification">, BootNotification2xRequest>
>;
export type Boot21 = Expect<
  Equal<CallRequest<"2.1", "BootNotification">, BootNotification2xRequest>
>;
export type Boot2xResponse = Expect<
  Equal<CallResponse<"2.0.1" | "2.1", "BootNotification">, BootNotification2xResponse>
>;
export type Reset201 = Expect<Equal<CallRequest<"2.0.1", "Reset">, Reset2xRequest<"2.0.1">>>;
export type Reset21 = Expect<Equal<CallRequest<"2.1", "Reset">, Reset2xRequest<"2.1">>>;
export type Reset2xResponse_ = Expect<
  Equal<CallResponse<"2.0.1" | "2.1", "Reset">, Reset2xResponse>
>;
