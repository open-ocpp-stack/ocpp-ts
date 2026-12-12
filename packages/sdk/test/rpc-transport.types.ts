// The transport SPI (ADR 0019), typed: SOAP endpoints, their sessions, and the channel.
import { call, createCsms, defineOffer } from "../src/index.js";
import { createSoapEndpoint, openLogicalSession } from "../src/rpc/transport.js";
import type { Channel, MessageHead } from "../src/rpc/transport.js";
import { schemas } from "../src/validation/v16.js";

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
  const head: MessageHead = { kind: "result", messageId: "m" };
  // @ts-expect-error A head names an outbound kind.
  const _refused: MessageHead = { kind: "refused", messageId: "m" };
  return [id, head];
}
