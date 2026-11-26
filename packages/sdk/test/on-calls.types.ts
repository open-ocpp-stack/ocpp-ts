// The handlers that onCalls takes. Compiled by `check`, not run.
import { call, onCalls, rejectCall } from "../src/index.js";
import type {
  HandlerContext,
  InboundOutcome,
  NegotiatedSession,
  RequestOf,
  Session,
  SessionOf,
  Endpoint,
  Offer,
} from "../src/index.js";
import { onCalls as rpcOnCalls } from "../src/rpc/index.js";
import type { ActionDescriptor } from "../src/validation/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
/** Compiles when `A` and `B` are the same type. */
function same<A, B>(equal: Equal<A, B>) {
  void equal;
}

type Ping = ActionDescriptor<"VendorPing", { at: string }, { status: "Alive" | "Busy" }>;
type Raw = ActionDescriptor<"VendorRaw">;
declare const station16: Session<"1.6", "json", "station">;
declare const csms16: Session<"1.6", "json", "csms">;
declare const csms16S: Session<"1.6", "soap", "csms">;
declare const station201: Session<"2.0.1", "json", "station">;
declare const csms201: Session<"2.0.1", "json", "csms">;
declare const station21: Session<"2.1", "json", "station">;
declare const csms21: Session<"2.1", "json", "csms">;
declare const vendor: Session<"1.6", "json", "csms", Ping | Raw>;
declare const negotiated: NegotiatedSession;

const remove: () => void = onCalls(csms16, {});
const removed: void = remove();
const sameFunction: typeof onCalls = rpcOnCalls;

// Requests and contexts are inferred, for each role and edition.
onCalls(csms16, {
  BootNotification: async (request, context) => {
    same<typeof request, RequestOf<"1.6", "BootNotification">>(true);
    same<typeof context, HandlerContext<typeof csms16, "BootNotification">>(true);
    await call(context.session, "Reset", { type: "Soft" });
    // @ts-expect-error A CSMS does not send it.
    await call(context.session, "Heartbeat", {});
    return { status: "Accepted", currentTime: "", interval: 0 };
  },
  Authorize({ idTag }, { action }) {
    const name: "Authorize" = action;
    return idTag === name ? rejectCall("OccurenceConstraintViolation") : { idTagInfo: { status: "Blocked" } }; // prettier-ignore
  },
  Heartbeat: () => ({ currentTime: "" }),
  StatusNotification: () => ({}),
});
onCalls(station16, {
  Reset: ({ type }, { session }) => {
    void call(session, "Heartbeat", {});
    return { status: type === "Hard" ? "Accepted" : "Rejected" };
  },
});
onCalls(csms201, {
  BootNotification: ({ reason, chargingStation: { vendorName } }, { action }) => ({
    status: reason === "PowerUp" ? "Accepted" : "Pending",
    currentTime: vendorName + action,
    interval: 0,
  }),
  NotifyReport: (_, { signal }) => (signal.aborted ? rejectCall("RpcFrameworkError") : {}),
});
onCalls(station201, {
  Reset: async ({ evseId }) => ({ status: evseId ? "Rejected" : "Accepted" }),
});
onCalls(csms21, { NotifySettlement: ({ pspRef }) => ({ receiptId: pspRef }) });
onCalls(station21, {
  Reset: ({ type }) => ({ status: type === "ImmediateAndResume" ? "Accepted" : "Rejected" }),
});
// Over SOAP, only the actions it has.
onCalls(csms16S, { Heartbeat: () => ({ currentTime: "" }) });
// @ts-expect-error An action of JSON only.
onCalls(csms16S, { SignCertificate: () => ({ status: "Accepted" }) });

// The vendor actions of the offer.
onCalls(vendor, {
  VendorPing: ({ at }, context) => {
    same<typeof context, HandlerContext<typeof vendor, "VendorPing">>(true);
    return { status: at === "" ? "Busy" : "Alive" };
  },
  VendorRaw: (request) => {
    same<typeof request, unknown>(true);
    return { whatever: 1 };
  },
  Heartbeat: async () => ({ currentTime: "" }),
});
// @ts-expect-error The response is that of the action.
onCalls(vendor, { VendorPing: () => ({ status: "Dead" }) });
// @ts-expect-error The request is that of the action.
onCalls(vendor, { VendorPing: ({ open }) => ({ status: open ? "Alive" : "Busy" }) });
// @ts-expect-error The session has not registered it.
onCalls(csms16, { VendorPing: () => ({ status: "Alive" }) });

// Keys that the session does not receive.
const beat = () => ({ currentTime: "" });
// @ts-expect-error A CSMS sends it.
onCalls(csms16, { Heartbeat: beat, Reset: () => ({ status: "Accepted" }) });
// @ts-expect-error No action has that name.
onCalls(csms16, { Hartbeat: beat });
// @ts-expect-error Nor beside another.
onCalls(csms16, { Heartbeat: beat, Hartbeat: beat });
// @ts-expect-error An action of 2.x.
onCalls(csms16, { NotifyReport: () => ({}) });
// @ts-expect-error An action of 1.6.
onCalls(csms21, { StartTransaction: () => ({ transactionId: 1, idTagInfo: {} }) });
// @ts-expect-error From the CSMS to a Local Controller only.
onCalls(station21, { PublishFirmware: () => ({ status: "Accepted" }) });
// @ts-expect-error A SEND.
onCalls(csms21, { NotifyPeriodicEventStream: () => {} });
// @ts-expect-error A symbol is no action.
onCalls(csms16, { Heartbeat: beat, [Symbol.iterator]: beat });

// The same keys in a variable.
const right = { Heartbeat: beat };
const maybe: { readonly Heartbeat?: typeof beat } = {};
const extra = { Heartbeat: beat, Nothing: beat };
const other = { Nothing: beat };
const either = [right, extra][0]!;
const wide: Record<string, typeof beat> = { Nothing: beat };
onCalls(csms16, right);
onCalls(csms16, maybe);
onCalls(csms16, { ...right, ...(negotiated.version === "1.6" && { Authorize: () => rejectCall("SecurityError") }) }); // prettier-ignore
// @ts-expect-error One of its keys is no action.
onCalls(csms16, extra);
// @ts-expect-error Nor in a copy.
onCalls(csms16, { ...extra });
// @ts-expect-error None of its keys is an action.
onCalls(csms16, other);
// @ts-expect-error One of the two has another key.
onCalls(csms16, either as typeof right | typeof extra);
// @ts-expect-error Any key.
onCalls(csms16, wide);

// A limit of the compiler: the type of an instance tells none of its methods from
// the properties of a map. The session refuses it with a TypeError.
class Handlers {
  Heartbeat() {
    return { currentTime: "" };
  }
}
onCalls(csms16, new Handlers());

// What is no map, and no handler.
// @ts-expect-error A list.
onCalls(csms16, [beat]);
// @ts-expect-error A function.
onCalls(csms16, beat);
// @ts-expect-error A `Map`.
onCalls(csms16, new Map([["Heartbeat", beat]]));
// @ts-expect-error Nothing.
onCalls(csms16, null);
// @ts-expect-error A map is required.
onCalls(csms16);
// @ts-expect-error An action without a handler is left out.
onCalls(csms16, { Heartbeat: undefined });
// @ts-expect-error A handler is a function.
onCalls(csms16, { Heartbeat: { currentTime: "" } });
// @ts-expect-error A handler has two parameters.
onCalls(csms16, { Heartbeat: (_request: object, _context: object, _more: object) => beat() });
// @ts-expect-error The request is that of the action.
onCalls(csms16, { Heartbeat: ({ idTag }: { idTag: string }) => ({ currentTime: idTag }) });
// @ts-expect-error The context is that of the action.
onCalls(csms16, { Heartbeat: (_: object, context: HandlerContext<typeof csms16, "Authorize">) => ({ currentTime: context.action }) }); // prettier-ignore

// Responses, as those of onCall.
// @ts-expect-error A response has the type of its action.
onCalls(csms16, { Heartbeat: () => ({ currentTime: 1 }) });
// @ts-expect-error An asynchronous one too.
onCalls(csms16, { Heartbeat: async () => ({ currentTime: 1 }) });
// @ts-expect-error A property is missing.
onCalls(csms16, { BootNotification: () => ({ status: "Accepted" }) });
// @ts-expect-error A CALL has a response.
onCalls(csms16, { Heartbeat: () => {} });
// @ts-expect-error A code of 2.x only.
onCalls(csms16, { StatusNotification: () => rejectCall("FormatViolation") });
// @ts-expect-error A code of 1.6 only.
onCalls(csms21, { StatusNotification: async () => rejectCall("FormationViolation") });
// In a branch, beside a response that is empty or whose properties are optional.
onCalls(csms16, {
  StatusNotification: (_, { signal }) => (signal.aborted ? rejectCall("FormationViolation") : {}),
});
onCalls(csms21, {
  StatusNotification: async (_, { signal }) => {
    if (signal.aborted) return rejectCall("FormatViolation");
    return {};
  },
});
// @ts-expect-error A code of 2.x only.
onCalls(csms16, { StatusNotification: (_, { signal }) => (signal.aborted ? rejectCall("FormatViolation") : {}) }); // prettier-ignore
// @ts-expect-error Nor in a promise.
onCalls(csms16, { StatusNotification: async (_, { signal }) => (signal.aborted ? rejectCall("FormatViolation") : {}) }); // prettier-ignore
onCalls(csms16, {
  StatusNotification: (_, { signal }) => {
    // @ts-expect-error Nor in a statement.
    if (signal.aborted) return rejectCall("FormatViolation");
    return {};
  },
});
onCalls(csms16, {
  StatusNotification: async (_, { signal }) => {
    // @ts-expect-error Nor in one of an asynchronous handler.
    if (signal.aborted) return rejectCall("FormatViolation");
    return {};
  },
});
// @ts-expect-error A code of 1.6 only.
onCalls(csms21, { StatusNotification: (_, { signal }) => (signal.aborted ? rejectCall("FormationViolation") : {}) }); // prettier-ignore
// @ts-expect-error Nor in a promise.
onCalls(csms21, { StatusNotification: async (_, { signal }) => (signal.aborted ? rejectCall("FormationViolation") : {}) }); // prettier-ignore
onCalls(csms21, {
  StatusNotification: (_, { signal }) => {
    // @ts-expect-error Nor in a statement.
    if (signal.aborted) return rejectCall("FormationViolation");
    return {};
  },
});
onCalls(csms21, {
  StatusNotification: async (_, { signal }) => {
    // @ts-expect-error Nor in one of an asynchronous handler.
    if (signal.aborted) return rejectCall("FormationViolation");
    return {};
  },
});
declare const outcome: InboundOutcome;
// @ts-expect-error An outcome of middleware is no response, where it is empty.
onCalls(csms16, { StatusNotification: () => outcome });
// @ts-expect-error Nor where every property is optional.
onCalls(csms21, { StatusNotification: async () => outcome });
// @ts-expect-error One wrong handler is enough.
onCalls(csms16, { Heartbeat: beat, StatusNotification: () => ({ status: "Accepted" }) });

// A session that is not settled, or none.
declare const union: SessionOf<Endpoint<"csms", readonly [Offer<"1.6">, Offer<"2.1">]>>;
// @ts-expect-error The version has not been narrowed.
onCalls(union, { Heartbeat: beat });
// @ts-expect-error Even for an empty map.
onCalls(negotiated, {});
// @ts-expect-error The role has not been narrowed.
onCalls(csms16 as typeof csms16 | typeof station16, {});
// @ts-expect-error An object of the same shape is no session.
onCalls({ version: "1.6", binding: "json", role: "csms" }, {});
if (union.version === "2.1") onCalls(union, { Heartbeat: (_, { session }) => {
  void call(session, "Reset", { type: "ImmediateAndResume" });
  return { currentTime: "" };
} }); // prettier-ignore
else onCalls(union, { Heartbeat: beat, StartTransaction: () => ({ transactionId: 1, idTagInfo: { status: "Accepted" } }) }); // prettier-ignore

void [removed, sameFunction];
