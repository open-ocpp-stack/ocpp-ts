// A minimal CSMS over WebSocket: `ws` under Node, `Bun.serve` under Bun.
//
//   node examples/websocket-csms.ts [--port 9000] [--subprotocol ocpp1.6] [--once]
//   bun examples/websocket-csms.ts ...
//
// It answers BootNotification with Accepted and prints one line per step.
// With `--once`, it stops after the first station: exit 0 once a station was
// answered, 1 when a handshake was rejected. `--subprotocol` restricts the
// CSMS to one of ocpp1.6 (default: all three), ocpp2.0.1 and ocpp2.1.
import { createCsms, defineOffer, onCall, onEvent } from "@open-ocpp-stack/ocpp-ts/rpc";
import type { Middleware, NegotiatedSession } from "@open-ocpp-stack/ocpp-ts/rpc";
import {
  bunServerAdapter,
  close,
  listenWebSocket,
  wsServerAdapter,
} from "@open-ocpp-stack/ocpp-ts/transports/websocket";
import { schemas as v16 } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import { schemas as v201 } from "@open-ocpp-stack/ocpp-ts/validation/v201";
import { schemas as v21 } from "@open-ocpp-stack/ocpp-ts/validation/v21";

/** The part of `Bun` this example uses: the SDK ships no Bun types. */
interface BunRuntime {
  serve(options: {
    readonly port: number;
    readonly hostname: string;
    readonly fetch: ReturnType<typeof bunServerAdapter>["fetch"];
    readonly websocket: ReturnType<typeof bunServerAdapter>["websocket"];
  }): { readonly port: number; stop(force: boolean): void };
}

// Node and Bun both have it: declared here, so that this file compiles
// without the types of either.
declare const process: { readonly argv: readonly string[]; exit(code: number): never };

/** The value of `--name`, or `fallback`. */
const option = (name: string, fallback: string): string => {
  const at = process.argv.indexOf("--" + name);
  return at < 0 ? fallback : (process.argv[at + 1] ?? fallback);
};
const port = Number(option("port", "0"));
const once = process.argv.includes("--once");
const subprotocol = option("subprotocol", "all");

const v16Offer = defineOffer({ version: "1.6", binding: "json", schemas: v16 });
const v201Offer = defineOffer({ version: "2.0.1", binding: "json", schemas: v201 });
const v21Offer = defineOffer({ version: "2.1", binding: "json", schemas: v21 });
const chosen =
  subprotocol === "ocpp1.6"
    ? ([v16Offer] as const)
    : subprotocol === "ocpp2.0.1"
      ? ([v201Offer] as const)
      : subprotocol === "ocpp2.1"
        ? ([v21Offer] as const)
        : subprotocol === "all"
          ? ([v16Offer, v201Offer, v21Offer] as const)
          : fail("Unknown subprotocol " + subprotocol);

function fail(message: string): never {
  console.log("csms: " + message);
  process.exit(1);
}

let answered = 0;
const answer = {
  currentTime: new Date().toISOString(),
  interval: 300,
  status: "Accepted",
} as const;

// The CSMS takes each session from the context of the first message it
// receives, through a middleware, and registers its handlers there, before the
// message reaches them. The `onConnection` of the listener gives each session
// as soon as it opens, for a CSMS that calls the station first.
const bound = new WeakSet<NegotiatedSession>();
const bind: Middleware = (context, next) => {
  const { session } = context;
  if (bound.has(session)) return next();
  bound.add(session);
  const booted = (): typeof answer => {
    answered += 1;
    console.log(`csms: BootNotification answered on ${session.version}`);
    return answer;
  };
  if (session.version === "1.6" && session.binding === "json" && session.role === "csms") {
    onCall(session, "BootNotification", booted);
  } else if (session.version === "2.0.1" && session.binding === "json" && session.role === "csms") {
    onCall(session, "BootNotification", booted);
  } else if (session.version === "2.1" && session.binding === "json" && session.role === "csms") {
    onCall(session, "BootNotification", booted);
  }
  return next();
};

const csms = createCsms({ offers: chosen, middleware: [bind] });
let stop: () => void = () => {};
const done = (code: number): void => {
  void close(listener).then(() => {
    stop();
    process.exit(code);
  });
};
onEvent(csms, "handshake-rejected", (event) => {
  console.log(`csms: handshake rejected (${event.failure.kind})`);
  // Told before the answer to the station: closing at once would cut it short.
  if (once) setTimeout(() => done(1), 500);
});
onEvent(csms, "connection-opened", (event) => {
  console.log(`csms: connection opened (${event.identity})`);
});
onEvent(csms, "connection-closed", (event) => {
  console.log(`csms: connection closed (${event.code})`);
  if (once && answered > 0) done(0);
});

const { Bun } = globalThis as { Bun?: BunRuntime };
let listener: ReturnType<typeof listenWebSocket>;
let listening: number;
if (Bun !== undefined) {
  // `listenWebSocket` first: `Bun.serve` reads the frame limit it sets.
  const server = bunServerAdapter();
  listener = listenWebSocket(csms, { server });
  const served = Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch: server.fetch,
    websocket: server.websocket,
  });
  stop = () => served.stop(true);
  listening = served.port;
} else {
  // Specifiers in a variable: a consumer compiles this file without the
  // types of Node or `ws`, and runs it under Bun without `ws` installed.
  const modules = { http: "node:http", ws: "ws" };
  const { createServer } = await import(modules.http);
  const { WebSocketServer } = await import(modules.ws);
  const http = createServer();
  listener = listenWebSocket(csms, { server: wsServerAdapter(WebSocketServer, http) });
  await new Promise<void>((resolve) => http.listen(port, "127.0.0.1", resolve));
  stop = () => {
    http.closeAllConnections();
    http.close();
  };
  listening = (http.address() as { port: number }).port;
}
const runtime = Bun === undefined ? "Node with ws" : "Bun.serve";
console.log(`csms: listening on ws://127.0.0.1:${listening}/ocpp (${runtime}, ${subprotocol})`);
