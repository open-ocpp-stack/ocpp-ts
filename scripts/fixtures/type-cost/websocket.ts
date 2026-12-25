// A station that connects over WebSocket and stays connected.
import { call, createStation, defineOffer } from "@open-ocpp-stack/ocpp-ts/rpc";
import {
  close,
  connectWebSocket,
  globalClient,
  retryBackOff,
} from "@open-ocpp-stack/ocpp-ts/transports/websocket";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";

const offer = defineOffer({ version: "1.6", binding: "json", schemas });
const station = createStation({ offers: [offer] });

export async function run(url: string) {
  const connected = await connectWebSocket(station, {
    url,
    identity: "CP1",
    client: globalClient(),
    reconnect: { backoff: retryBackOff({ waitMinimum: 1000, randomRange: 500, repeatTimes: 3 }) },
  });
  if (!connected.ok) return connected.error.kind;
  const beat = await call(connected.value.session, "Heartbeat", {});
  await close(connected.value);
  if (beat.ok) return beat.value.currentTime;
  return connected.value.state;
}
