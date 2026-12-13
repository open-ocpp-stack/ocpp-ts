// The transport SPI (ADR 0019), typed: SOAP endpoints, their sessions, and the channel.
import { call, createCsms, defineOffer, events } from "../src/index.js";
import { createSoapEndpoint, openLogicalSession } from "../src/rpc/transport.js";
import type { Channel, MessageHead } from "../src/rpc/transport.js";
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
const soap = defineOffer({ version: "1.6", binding: "soap", schemas });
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

// The type arguments of `defineOffer` keep their order: the extensions second,
// the binding last, so an explicit `<V, X>` means what it did before SOAP.
export function explicit(actions: readonly (Ping & { readonly action: "VendorPing" })[]) {
  const extensions = { actions };
  const vendor = defineOffer<"1.6", Ping>({ version: "1.6", binding: "json", schemas, extensions });
  same<typeof vendor, Offer<"1.6", "json", Ping>>(true);
  const vendorSoap = defineOffer<"1.6", Ping, "soap">({
    version: "1.6",
    binding: "soap",
    schemas,
    extensions,
  });
  same<typeof vendorSoap, Offer<"1.6", "soap", Ping>>(true);
  same<typeof soap, Offer<"1.6", "soap">>(true);
  // @ts-expect-error Explicit `<V, X>` is a JSON offer, as it always was.
  defineOffer<"1.6", Ping>({ version: "1.6", binding: "soap", schemas, extensions });
  // @ts-expect-error The binding is not the second type argument.
  defineOffer<"1.6", "soap">({ version: "1.6", binding: "soap", schemas });
  return [vendor, vendorSoap];
}
