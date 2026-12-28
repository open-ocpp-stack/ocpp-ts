// The vendor actions that a session takes from the registry of its offer.
// Positive and negative type tests.
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onSend,
  send,
  submit,
} from "../src/index.js";
import type {
  CallFailure,
  Endpoint,
  HandlerContext,
  NegotiatedSession,
  Offer,
  Operation,
  CallError,
  Result,
  RpcErrorCode,
  Session,
  SessionOf,
} from "../src/index.js";
import type { NoReply, UncheckedReply } from "../src/rpc/testing.js";
import { defineAction } from "../src/validation/index.js";
import type { ActionDescriptor } from "../src/validation/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas21 } from "../src/validation/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

const schema = { $schema: "http://json-schema.org/draft-04/schema#", type: "object" } as const;
const common = {
  request: schema,
  response: schema,
  routes: [{ sender: "csms", receiver: "station" }],
} as const;
type PingRequest = { readonly at: string };
type PingResponse = { status: "Alive" | "Busy" };
type DoorRequest = { open: boolean };
type DoorResponse = { angle: number };
const ping = defineAction<"VendorPing", PingRequest, PingResponse>({
  ...common,
  action: "VendorPing",
});
const door = defineAction<"VendorDoor", DoorRequest, DoorResponse>({
  ...common,
  action: "VendorDoor",
});
const raw = defineAction({ ...common, action: "VendorRaw" });
// The other type of a registry that a condition decides of.
const ping2 = defineAction<"VendorPing", DoorRequest, DoorResponse>({
  ...common,
  action: "VendorPing",
});
type Ping = typeof ping;
type Door = typeof door;
type Raw = typeof raw;

const base16 = { version: "1.6", binding: "json", schemas: schemas16 } as const;
const base21 = { version: "2.1", binding: "json", schemas: schemas21 } as const;
const both16 = defineOffer({ ...base16, extensions: { actions: [ping, door, raw] } });
const ping21 = defineOffer({ ...base21, extensions: { actions: [ping] } });
const station = createStation({ offers: [both16] });
const csms = createCsms({ offers: [defineOffer(base16)] });

declare const plain: Session<"1.6", "json", "csms">;
declare const vendor: Session<"1.6", "json", "csms", Ping | Door | Raw>;
declare const vendor21: Session<"2.1", "json", "station", Ping>;

const at = "2026-01-01T00:00:00Z";
const alive = { status: "Alive" } as const;

type Outcome<T> = Promise<Result<T, CallFailure>>;
export type OperationTypes = [
  Expect<Equal<Parameters<typeof call<typeof vendor, "VendorPing">>[2], PingRequest>>,
  Expect<Equal<ReturnType<typeof call<typeof vendor, "VendorPing">>, Outcome<PingResponse>>>,
  Expect<Equal<Parameters<typeof submit<typeof vendor, "VendorDoor">>[2], DoorRequest>>,
  Expect<Equal<ReturnType<typeof submit<typeof vendor, "VendorDoor">>, Operation<DoorResponse>>>,
  Expect<Equal<Parameters<typeof call<typeof vendor, "VendorRaw">>[2], unknown>>,
  Expect<Equal<ReturnType<typeof call<typeof vendor, "VendorRaw">>, Outcome<unknown>>>,
  Expect<
    Equal<
      Parameters<typeof onCall<typeof vendor21, "VendorPing">>[2],
      (
        request: PingRequest,
        context: HandlerContext<typeof vendor21, "VendorPing">,
      ) =>
        | PingResponse
        | CallError<RpcErrorCode<"2.1">>
        | UncheckedReply
        | NoReply
        | Promise<PingResponse | CallError<RpcErrorCode<"2.1">> | UncheckedReply | NoReply>
    >
  >,
  Expect<
    Equal<
      Parameters<typeof onCall<typeof vendor, "VendorRaw">>[2],
      (request: unknown, context: HandlerContext<typeof vendor, "VendorRaw">) => unknown
    >
  >,
];

async function calls() {
  const result = await call(vendor, "VendorPing", { at });
  if (result.ok) {
    const status: "Alive" | "Busy" = result.value.status;
    // @ts-expect-error The response is that of the action.
    void result.value.angle;
    void status;
  }
  const opened = await submit(vendor, "VendorDoor", { open: true }).outcome;
  if (opened.ok) void opened.value.angle.toFixed();
  const anything = await call(vendor, "VendorRaw", { whatever: 1 });
  // @ts-expect-error Payloads that are not declared are unknown.
  if (anything.ok) void anything.value.whatever;
  // The actions of the catalog keep their payloads.
  await call(vendor, "Reset", { type: "Soft" });
  // @ts-expect-error A catalog payload is that of its action.
  await call(vendor, "Reset", { at });
  // @ts-expect-error The request is that of the action.
  await call(vendor, "VendorPing", { at: 1 });
  // @ts-expect-error The request of another vendor action is not its own.
  submit(vendor, "VendorPing", { open: true });
  // @ts-expect-error A request has no other property.
  await call(vendor, "VendorDoor", { open: true, at });
  // @ts-expect-error No registration has that name.
  await call(vendor, "VendorPong", { at });
  // @ts-expect-error An action is a name that the registry settles.
  await call(vendor, "VendorPing" as string, { at });
  // @ts-expect-error The session has not registered it.
  await call(plain, "VendorPing", { at });
  // @ts-expect-error A vendor action does not make a catalog one change direction.
  await call(vendor, "Authorize", { idTag: "tag" });
}

function handlers() {
  onCall(vendor21, "VendorPing", () => ({ status: "Alive" }));
  onCall(vendor21, "VendorPing", async () => ({ status: "Busy" }));
  onCall(vendor21, "VendorPing", ({ at: given }) => ({ status: given === "" ? "Busy" : "Alive" }));
  onCall(vendor, "VendorDoor", async ({ open }) => ({ angle: open ? 90 : 0 }));
  onCall(vendor, "VendorRaw", () => ({ whatever: 1 }));
  // @ts-expect-error A request that is not declared is unknown.
  onCall(vendor, "VendorRaw", ({ whatever }) => ({ whatever }));
  // @ts-expect-error The response is that of the action.
  onCall(vendor21, "VendorPing", () => ({ status: "Dead" }));
  // @ts-expect-error An asynchronous response is that of the action too.
  onCall(vendor21, "VendorPing", async () => ({ angle: 1 }));
  // @ts-expect-error A CALL has a response.
  onCall(vendor, "VendorDoor", () => {});
  // @ts-expect-error The request is that of the action.
  onCall(vendor21, "VendorPing", ({ open }) => ({ status: open ? "Alive" : "Busy" }));
  // @ts-expect-error The session has not registered it.
  onCall(vendor21, "VendorDoor", () => ({ angle: 1 }));
  // @ts-expect-error The session has not registered it.
  onCall(plain, "VendorPing", () => ({ status: "Alive" }));
  // The actions of the catalog keep their payloads.
  onCall(vendor, "Authorize", () => ({ idTagInfo: { status: "Accepted" } }));
  // @ts-expect-error A catalog response is that of its action.
  onCall(vendor, "Authorize", () => ({ status: "Alive" }));
}

// An extension action is a CALL.
function sends(csms21: Session<"2.1", "json", "csms", Ping>) {
  // @ts-expect-error A vendor action is not sent in a SEND.
  void send(vendor21, "VendorPing", { at });
  // @ts-expect-error A vendor action is not received in a SEND.
  onSend(csms21, "VendorPing", () => {});
}

// An action that is a union does not mix the payloads of its members.
function unions(
  vendors: "VendorPing" | "VendorDoor",
  mixed: "VendorPing" | "Reset",
  received: "VendorPing" | "Authorize",
) {
  // @ts-expect-error Two vendor actions.
  void call(vendor, vendors, { at });
  // @ts-expect-error A vendor action and one of the catalog, with the payload of the first.
  void call(vendor, mixed, { at });
  // @ts-expect-error A vendor action and one of the catalog, with the payload of the second.
  submit(vendor, mixed, { type: "Soft" });
  // @ts-expect-error Neither does a registration.
  onCall(vendor, received, () => ({ status: "Alive" }));
  // @ts-expect-error Neither do explicit type arguments.
  void call<typeof vendor, "VendorPing" | "Reset">(vendor, "Reset", { at });
  if (mixed === "Reset") void call(vendor, mixed, { type: "Soft" });
  else void call(vendor, mixed, { at });
}

// Names that are not settled, and those of the catalog, add nothing.
function names(
  unsettled: Session<
    "1.6",
    "json",
    "csms",
    | ActionDescriptor<string>
    | ActionDescriptor<`Acme${string}`>
    | ActionDescriptor<"VendorA" | "VendorB">
  >,
  catalog: Session<
    "1.6",
    "json",
    "csms",
    ActionDescriptor<"Reset"> | ActionDescriptor<"Authorize">
  >,
  twice: Session<"1.6", "json", "csms", Ping | typeof ping2 | Door>,
) {
  // @ts-expect-error A registry of strings gives no name.
  void call(unsettled, "Whatever", {});
  // @ts-expect-error A template gives no name.
  void call(unsettled, "AcmePing", {});
  // @ts-expect-error A union gives no name: only one of them is registered.
  void call(unsettled, "VendorA", {});
  void call(unsettled, "Reset", { type: "Soft" });
  // @ts-expect-error A catalog action keeps its payloads.
  void call(catalog, "Reset", { whatever: 1 });
  // @ts-expect-error A catalog action keeps its direction.
  void call(catalog, "Authorize", { idTag: "tag" });
  // @ts-expect-error One registry has one action of a name: which one is not known.
  void call(twice, "VendorPing", { at });
  // @ts-expect-error Neither type may be the registered one.
  onCall(twice, "VendorPing", () => ({ status: "Alive" }));
  // @ts-expect-error Forgetting one of the two does not tell which is registered.
  const chosen: Session<"1.6", "json", "csms", Ping> = twice;
  void call(twice, "VendorDoor", { open: true });
  return chosen;
}

// Each side has its own registry.
function sides() {
  const result = connectMemory(station, csms);
  if (!result.ok) return;
  onCall(result.value.station, "VendorPing", ({ at: given }) => ({
    status: given === "" ? "Busy" : "Alive",
  }));
  // @ts-expect-error The CSMS has not registered the action of the station.
  void call(result.value.csms, "VendorPing", { at });
  void call(result.value.csms, "Reset", { type: "Soft" });
  // The direction of a vendor action is a rule of the run time.
  void call(result.value.station, "VendorPing", { at });
}

type TwoOffers = readonly [typeof ping21, typeof both16];
type EitherOffer = readonly [Offer<"1.6" | "2.1", "json", Ping>];
function narrowing(
  session: SessionOf<Endpoint<"csms", TwoOffers>>,
  either: SessionOf<Endpoint<"csms", EitherOffer>>,
) {
  // @ts-expect-error The version has not been narrowed, though both register it.
  void call(session, "VendorPing", { at });
  // @ts-expect-error The version has not been narrowed.
  void call(either, "VendorPing", { at });
  if (session.version === "1.6") void call(session, "VendorDoor", { open: true });
  // @ts-expect-error The registry of 2.1 does not have it.
  else void call(session, "VendorDoor", { open: true });
  if (session.version === "2.1") void call(session, "VendorPing", { at });
  if (either.version === "2.1") onCall(either, "VendorPing", () => ({ status: "Alive" }));
  else submit(either, "VendorPing", { at });
}

// A registry stays on JSON.
function soap(session: Session<"1.6", "soap", "csms", Ping>) {
  // @ts-expect-error No vendor action travels over SOAP.
  void call(session, "VendorPing", { at });
  // @ts-expect-error No vendor action is received over SOAP.
  onCall(session, "VendorPing", () => alive);
  void call(session, "Reset", { type: "Soft" });
}

function forgetting(either: Session<"1.6", "json", "csms", Ping> | typeof plain) {
  const forgotten: typeof plain = vendor;
  // @ts-expect-error The registry is forgotten.
  void call(forgotten, "VendorPing", { at });
  const fewer: Session<"1.6", "json", "csms", Ping> = vendor;
  void call(fewer, "VendorPing", { at });
  // @ts-expect-error That action is forgotten.
  void call(fewer, "VendorDoor", { open: true });
  // @ts-expect-error Only one of these sessions has it.
  void call(either, "VendorPing", { at });
  const negotiated: NegotiatedSession = vendor;
  if (negotiated.version === "1.6" && negotiated.binding === "json" && negotiated.role === "csms") {
    void call(negotiated, "Reset", { type: "Soft" });
    // @ts-expect-error Narrowing does not give the registry back.
    void call(negotiated, "VendorPing", { at });
  }
}

// Of any registry, a function knows the catalog and the actions it names.
function generic<X extends ActionDescriptor>(
  any: Session<"1.6", "json", "csms", X>,
  some: Session<"1.6", "json", "csms", Ping>,
) {
  void call(any, "Reset", { type: "Soft" });
  // @ts-expect-error Nothing is known of the registry.
  void call(any, "VendorPing", { at });
  void call(some, "VendorPing", { at });
}

void [calls, handlers, sends, unions, names, sides, narrowing, soap, forgetting];
void [generic(vendor, vendor), alive];
