// Run by `bun` from `websocket-framing-faults.test.ts`: an SDK CSMS behind
// `Bun.serve`, and the framing faults of #285 written by a raw station. Prints
// one JSON object, per case: the endpoint's connection events, the texts and
// close codes it wrote, and how many times the CALL was handled.
import { createCsms, onCall, onEvent } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { bunServerAdapter } from "../src/transports/websocket/adapters/bun-server.js";
import type { BunServerAdapter } from "../src/transports/websocket/adapters/bun-server.js";
import { close } from "../src/transports/websocket/close.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { OPCODE, closeCodeOf } from "./lower-layer/frames.js";
import { framingFaults, validFramings } from "./lower-layer/framing-faults.js";
import { rawClient } from "./lower-layer/raw-peer.js";
import { offer16, untyped } from "./session-peer.js";

/** The part of `Bun` this script uses: the SDK has no Bun types. */
interface BunRuntime {
  serve(options: {
    readonly port: 0;
    readonly hostname: string;
    readonly fetch: BunServerAdapter["fetch"];
    readonly websocket: BunServerAdapter["websocket"];
  }): { readonly port: number; stop(force: boolean): void };
}
const { Bun } = globalThis as unknown as { Bun: BunRuntime };

const heartbeat = { currentTime: "2026-01-01T00:00:00.000Z" };
const call = '[2,"\u00e91","Heartbeat",{}]';
let handled = 0;
const csms = createCsms({
  offers: [offer16],
  middleware: [
    (context, next) => {
      untyped(onCall, context.session, "Heartbeat", () => {
        handled += 1;
        return heartbeat;
      });
      return next();
    },
  ],
});
let told: string[] = [];
const summary = (event: EndpointEvent): string => {
  if (event.type === "connection-closed") {
    return `connection-closed ${event.code} ${event.clean ? "clean" : "not-clean"} ${event.initiator}`;
  }
  if (event.type === "session-ended") return `session-ended ${event.initiator}`;
  return event.type;
};
for (const type of ["session-ended", "connection-closed", "limit"] as const) {
  onEvent(csms, type, (event) => told.push(summary(event)));
}
const adapter = bunServerAdapter();
const listener = listenWebSocket(csms, { server: adapter, limits: { pingIntervalMs: 0 } });
// The reasons Bun gives its `close` handler with 1006, as they reach the adapter.
let reasons: string[] = [];
const served = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: adapter.fetch,
  websocket: {
    ...adapter.websocket,
    close(ws, code, reason) {
      if (code === 1006 && reason !== "") reasons.push(reason);
      adapter.websocket.close(ws, code, reason);
    },
  },
});

const until = async (check: () => boolean): Promise<void> => {
  for (let tries = 0; !check(); tries += 1) {
    if (tries > 400) throw new Error("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const rows: Record<string, unknown> = {};
for (const fault of [...framingFaults, ...validFramings]) {
  told = [];
  handled = 0;
  reasons = [];
  const raw = await rawClient(`ws://127.0.0.1:${served.port}/ocpp/CP1`, "ocpp1.6");
  raw.write(fault.bytes("toServer", call));
  const texts = () =>
    raw.frames.filter((f) => f.opcode === OPCODE.text).map((f) => f.payload.toString());
  if (fault.verdict.kind === "fail")
    await until(() => told.some((line) => line.startsWith("connection-closed")));
  else await until(() => texts().length > 0);
  rows[fault.name] = {
    told: [...told],
    texts: texts(),
    closes: raw.frames.filter((f) => f.opcode === OPCODE.close).map(closeCodeOf),
    handled,
    reasons: [...reasons],
  };
  raw.destroy();
  if (fault.verdict.kind !== "fail")
    await until(() => told.some((line) => line.startsWith("connection-closed")));
}
await close(listener);
served.stop(true);
process.stdout.write(JSON.stringify(rows));
