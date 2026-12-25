// Functions around `call` and `onCalls`, from the exported types. Compiled by
// `check`, not run.
import { call, onCalls, submit } from "../src/index.js";
import type {
  CallArguments,
  CallHandlers,
  CallFailure,
  CallResult,
  OutgoingAction,
  RequestOf,
  ResponseOf,
  Result,
  Session,
} from "../src/index.js";
import type { ActionDescriptor } from "../src/validation/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
/** Compiles when `A` and `B` are the same type. */
function same<A, B>(equal: Equal<A, B>) {
  void equal;
}

type Ping = ActionDescriptor<"VendorPing", { at: string }, { alive: boolean }>;
type Station = Session<"1.6", "json", "station">;
type Csms = Session<"1.6", "json", "csms">;
type Vendor = Session<"1.6", "json", "station", Ping>;
declare const station: Station;
declare const csms: Csms;
declare const vendor: Vendor;

const request = <const A extends OutgoingAction<Station>>(...args: CallArguments<Station, A>) =>
  call<Station, A>(station, ...args);
const start = <const A extends OutgoingAction<Vendor>>(...args: CallArguments<Vendor, A>) =>
  submit<Vendor, A>(vendor, ...args).outcome;

const beat = request("Heartbeat", {}, { deadlines: { responseMs: 1 } });
same<typeof beat, Promise<Result<ResponseOf<"1.6", "Heartbeat">, CallFailure>>>(true);
same<typeof beat, Promise<CallResult<Station, "Heartbeat">>>(true);
const pinged = start("VendorPing", { at: "" });
same<typeof pinged, Promise<Result<{ alive: boolean }, CallFailure>>>(true);
same<CallArguments<Station, "BootNotification">[1], RequestOf<"1.6", "BootNotification">>(true);

// @ts-expect-error chargePointModel is missing
void request("BootNotification", { chargePointVendor: "" });
// @ts-expect-error a station does not send it
void request("Reset", { type: "Soft" });
// @ts-expect-error not registered in the offer of this session
void request("VendorPing", { at: "" });
// @ts-expect-error the payload of the vendor action
void start("VendorPing", { at: 1 });
declare const either: "Heartbeat" | "BootNotification";
// @ts-expect-error the payloads of two actions could be mixed
void request(either, {});

const handlers = {
  BootNotification: (payload, { session }) => {
    same<typeof payload, RequestOf<"1.6", "BootNotification">>(true);
    same<typeof session, Csms>(true);
    return { status: "Accepted", currentTime: "", interval: 0 };
  },
} satisfies CallHandlers<Csms>;
onCalls(csms, handlers);
// @ts-expect-error a CSMS receives them, a station does not
onCalls(station, handlers);
// @ts-expect-error a CSMS does not receive it
export const reversed = { Reset: () => ({ status: "Accepted" }) } satisfies CallHandlers<Csms>;
export const wrongStatus = {
  // @ts-expect-error not a status of the response
  BootNotification: () => ({ status: "Sure", currentTime: "", interval: 0 }),
} satisfies CallHandlers<Csms>;
