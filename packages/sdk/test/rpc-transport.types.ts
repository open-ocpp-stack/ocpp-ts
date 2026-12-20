// The transport SPI (ADR 0019), typed: SOAP endpoints, their sessions, and the channel.
import { call, createCsms, defineOffer, events } from "../src/index.js";
import {
  PayloadRefusedError,
  createSoapEndpoint,
  defineBindingOffer,
  openLogicalSession,
} from "../src/rpc/transport.js";
import type { BindingCheck, Channel, MessageHead } from "../src/rpc/transport.js";
import type { Offer } from "../src/index.js";
import type { ActionDescriptor } from "../src/validation/index.js";
import { schemas } from "../src/validation/v16.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function same<A, B>(equal: Equal<A, B>) {
  void equal;
}
type Ping = ActionDescriptor<"VendorPing", { at: string }, { status: "Alive" }>;

declare const channel: Channel;
declare const check: BindingCheck;
const actions = { station: [], csms: [] };
const soap = defineBindingOffer({ version: "1.6", binding: "soap", check, actions });
const json = defineOffer({ version: "1.6", binding: "json", schemas });
const csms = createSoapEndpoint("csms", { offers: [soap] });
const options = {
  identity: "CP1",
  channel,
  initiator: () => "peer" as const,
  reason: () => "closed" as const,
};

export async function typed() {
  const { session, connectionId } = openLogicalSession(csms, "csms", options);
  const id: string = connectionId;
  // A CSMS of 1.6 SOAP calls the station's ChargePointService.
  await call(session, "GetConfiguration", {});
  // @ts-expect-error The Security Whitepaper's actions have no SOAP binding.
  await call(session, "SignedUpdateFirmware", {} as never);
  // @ts-expect-error The role is that of the endpoint.
  openLogicalSession(csms, "station", options);
  // @ts-expect-error A JSON endpoint has no logical session.
  openLogicalSession(createCsms({ offers: [json] }), "csms", options);
  // @ts-expect-error A SOAP endpoint takes SOAP offers.
  createSoapEndpoint("csms", { offers: [json] });
  // The events of a SOAP endpoint stream as those of any other.
  const stream = events(csms, { buffer: 1, types: ["logical-connection-closed"] });
  const next = await stream.next();
  if (!next.done) {
    const reason: "closed" | "expired" = next.value.reason;
    void reason;
  }
  const head: MessageHead = { kind: "result", messageId: "m" };
  // @ts-expect-error A head names an outbound kind.
  const _refused: MessageHead = { kind: "refused", messageId: "m" };
  return [id, head];
}

// `defineOffer` is JSON-only (ADR 0020): its type arguments are the version and
// the extensions, and a SOAP offer is the SPI's.
export function explicit(actions: readonly (Ping & { readonly action: "VendorPing" })[]) {
  const extensions = { actions };
  const vendor = defineOffer<"1.6", Ping>({ version: "1.6", binding: "json", schemas, extensions });
  same<typeof vendor, Offer<"1.6", "json", Ping>>(true);
  same<typeof soap, Offer<"1.6", "soap">>(true);
  // @ts-expect-error defineOffer is JSON-only: a SOAP offer is defineSoapOffer's.
  defineOffer({ version: "1.6", binding: "soap", schemas });
  // @ts-expect-error defineOffer takes the version and the extensions, no binding.
  defineOffer<"1.6", Ping, "soap">({ version: "1.6", binding: "json", schemas, extensions });
  return [vendor];
}

// The SPI of a binding check.
export function bindings() {
  const refusal = new PayloadRefusedError({
    instancePath: "/a",
    keyword: "minOccurs",
    category: "occurrence",
  });
  const keyword: string = refusal.diagnostic.keyword;
  const good: BindingCheck = ({ requester }) =>
    requester === "station" ? undefined : { instancePath: "", keyword: "type", category: "type" };
  // @ts-expect-error A binding check has no `limit`: it never stops short.
  const bad: BindingCheck = () => ({ instancePath: "", keyword: "x", category: "limit" });
  // @ts-expect-error A binding offer takes no schemas.
  defineBindingOffer({ version: "1.6", binding: "soap", check, actions, schemas });
  const profiles = { profiles: [] };
  // @ts-expect-error A binding offer takes no compatibility (ADR 0020 D4).
  defineBindingOffer({ version: "1.6", binding: "soap", check, actions, compatibility: profiles });
  defineBindingOffer({ version: "1.5", binding: "soap", check, actions });
  // @ts-expect-error A binding offer is SOAP on 1.2, 1.5 or 1.6.
  defineBindingOffer({ version: "2.0.1", binding: "soap", check, actions });
  return [keyword, good, bad];
}
