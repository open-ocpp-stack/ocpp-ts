// A station and a CSMS over SOAP, of the opt-in package.
import { call, onCalls } from "@open-ocpp-stack/ocpp-ts/rpc";
import {
  createSoapCsms,
  createSoapStation,
  defineSoapOffer,
} from "@open-ocpp-stack/ocpp-ts-soap/transport";

const offers = [defineSoapOffer({ version: "1.6" })] as const;

export const csms = createSoapCsms({
  offers,
  authenticate: () => ({}),
  authorizeIdentity: () => true,
  acceptCallback: () => false,
  onSession: (session) => {
    onCalls(session, {
      BootNotification: () => ({ status: "Accepted", currentTime: "", interval: 300 }),
      Heartbeat: () => ({ currentTime: "" }),
      StatusNotification: () => ({}),
    });
  },
});

export async function beat(csmsUrl: string) {
  const station = createSoapStation({
    offers,
    identity: "CP1",
    csmsUrl,
    authenticate: () => undefined,
  });
  const answered = await call(station.session, "Heartbeat", {});
  station.close();
  return answered.ok ? answered.value.currentTime : answered.error.kind;
}
