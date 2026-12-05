// A minimal station over WebSocket: the `ws` client under Node, unless
// `--client global` is given, and the global `WebSocket` under Bun. It sends
// BootNotification and closes.
//
//   node examples/websocket-station.ts --url ws://127.0.0.1:9000/ocpp [--identity CP1] [--subprotocol ocpp1.6] [--client ws|global]
//   bun examples/websocket-station.ts ...
//
// It prints one line per step: exit 0 once the CSMS accepted it, 1 otherwise.
// `--subprotocol` is the one it offers: ocpp1.6 (default), ocpp2.0.1 or ocpp2.1.
import { call, createStation, defineOffer } from "@open-ocpp-stack/ocpp-ts/rpc";
import {
  close,
  connectWebSocket,
  globalClient,
  wsClient,
} from "@open-ocpp-stack/ocpp-ts/transports/websocket";
import { schemas as v16 } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import { schemas as v201 } from "@open-ocpp-stack/ocpp-ts/validation/v201";
import { schemas as v21 } from "@open-ocpp-stack/ocpp-ts/validation/v21";

// Node and Bun both have it: declared here, so that this file compiles
// without the types of either.
declare const process: { readonly argv: readonly string[]; exit(code: number): never };

/** The value of `--name`, or `fallback`. */
const option = (name: string, fallback: string): string => {
  const at = process.argv.indexOf("--" + name);
  return at < 0 ? fallback : (process.argv[at + 1] ?? fallback);
};
const url = option("url", "ws://127.0.0.1:9000/ocpp");
const identity = option("identity", "CP1");
const subprotocol = option("subprotocol", "ocpp1.6");

function fail(message: string): never {
  console.log("station: " + message);
  process.exit(1);
}

const bun = "Bun" in globalThis;
// `--client global` takes the global `WebSocket` under Node too.
const globalWebSocket = bun || option("client", "ws") === "global";
// A specifier in a variable: a consumer compiles this file without the types
// of `ws`, and runs it under Bun without `ws` installed.
const ws = "ws";
const client = globalWebSocket ? globalClient() : wsClient((await import(ws)).default);
const runtime = (bun ? "Bun" : "Node") + (globalWebSocket ? ", global WebSocket" : ", ws");
// The origin and the path only: the userinfo and the query may hold secrets.
const { origin, pathname } = new URL(url);
const shown = origin + pathname.replace(/\/$/, "");
console.log(`station: connecting to ${shown}/${identity} offering ${subprotocol} (${runtime})`);

const chargePoint = { chargePointVendor: "Example Vendor", chargePointModel: "Example Station" };

let status: string;
if (subprotocol === "ocpp1.6") {
  const station = createStation({
    offers: [defineOffer({ version: "1.6", binding: "json", schemas: v16 })],
  });
  const connected = await connectWebSocket(station, { url, identity, client });
  if (!connected.ok) fail(`handshake failed (${connected.error.kind})`);
  console.log("station: connected with ocpp1.6");
  const booted = await call(connected.value.session, "BootNotification", chargePoint);
  await close(connected.value);
  if (!booted.ok) fail(`BootNotification failed (${booted.error.kind})`);
  status = booted.value.status;
} else if (subprotocol === "ocpp2.0.1" || subprotocol === "ocpp2.1") {
  const offer =
    subprotocol === "ocpp2.0.1"
      ? defineOffer({ version: "2.0.1", binding: "json", schemas: v201 })
      : defineOffer({ version: "2.1", binding: "json", schemas: v21 });
  const station = createStation({ offers: [offer] });
  const connected = await connectWebSocket(station, { url, identity, client });
  if (!connected.ok) fail(`handshake failed (${connected.error.kind})`);
  console.log(`station: connected with ${subprotocol}`);
  const { session } = connected.value;
  const boot = {
    reason: "PowerUp",
    chargingStation: { vendorName: "Example Vendor", model: "Example Station" },
  } as const;
  // The same request in both versions: each call is typed by its own.
  const booted =
    session.version === "2.0.1"
      ? await call(session, "BootNotification", boot)
      : await call(session, "BootNotification", boot);
  await close(connected.value);
  if (!booted.ok) fail(`BootNotification failed (${booted.error.kind})`);
  status = booted.value.status;
} else fail("unknown subprotocol " + subprotocol);

console.log(`station: BootNotification ${status}`);
process.exit(status === "Accepted" ? 0 : 1);
