// Measures what one CALL and its reply cost a station's session, the socket left
// out: it answers in the same process, from a fixed text. Run by hand, under Node
// or Bun, after `bun run build`:
//   node scripts/measure-session.mjs [runs] [dist]
// `dist` is another build of the SDK, to compare with. Each timing runs in its own
// process; the table shows medians of the CPU time, which the load of the machine
// changes less than the time elapsed.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const self = fileURLToPath(import.meta.url);
const built = fileURLToPath(new URL("../packages/sdk/dist", import.meta.url));

const WARM_UP_CALLS = 5000;
const CALLS = 20_000;

const timestamp = "2026-01-02T03:04:05.000Z";
const sampled = (measurand, unit, value) => ({
  value,
  context: "Sample.Periodic",
  format: "Raw",
  measurand,
  location: "Outlet",
  unit,
});
const meterValues = {
  connectorId: 1,
  transactionId: 1,
  meterValue: [
    {
      timestamp,
      sampledValue: [
        sampled("Energy.Active.Import.Register", "Wh", "12345"),
        sampled("Power.Active.Import", "W", "7200"),
        sampled("Current.Import", "A", "31.3"),
      ],
    },
  ],
};

const EXCHANGES = {
  "call, Heartbeat": {
    action: "Heartbeat",
    request: {},
    response: { currentTime: timestamp },
  },
  "call, MeterValues": { action: "MeterValues", request: meterValues, response: {} },
  "submitUnchecked, MeterValues, each frame shown to claimFrames": {
    action: "MeterValues",
    request: meterValues,
    response: {},
    simulator: true,
  },
};

/** Microseconds of CPU for one CALL, its reply included. */
async function measure(dist, { action, request, response, simulator = false }) {
  const load = (path) => import(pathToFileURL(resolve(dist, path)).href);
  const { createStation, defineOffer } = await load("index.js");
  const { call } = await load("rpc/index.js");
  const { claimFrames, submitUnchecked } = await load("rpc/testing.js");
  const { connectWebSocket } = await load("transports/websocket/index.js");
  const { schemas } = await load("validation/v16.js");

  const reply = JSON.stringify(response);
  let listener;
  const socket = {
    readyState: 1,
    protocol: "ocpp1.6",
    send(text) {
      const id = text.slice(3, text.indexOf('"', 4));
      listener.text(`[3,${id}",${reply}]`);
    },
    close() {},
    listen(given) {
      listener = given;
    },
  };
  const client = {
    open(_url, _protocols, _limits, done) {
      done({ kind: "open", socket });
      return () => {};
    },
  };
  const station = createStation({
    offers: [defineOffer({ version: "1.6", binding: "json", schemas })],
  });
  const connected = await connectWebSocket(station, {
    url: "ws://localhost/",
    identity: "CP001",
    client,
    limits: { pingIntervalMs: 0 },
  });
  if (!connected.ok) throw new Error(connected.error.kind);
  const { session } = connected.value;
  let seen = 0;
  if (simulator) claimFrames(session, ({ decoded }) => (seen += decoded.ok ? 1 : 0) < 0);
  const exchange = simulator
    ? () => submitUnchecked(session, action, request).outcome
    : () => call(session, action, request);
  const run = async (count) => {
    const start = process.cpuUsage();
    for (let sent = 0; sent < count; sent += 1) {
      const outcome = await exchange();
      if (!outcome.ok) throw new Error(outcome.error.kind);
    }
    const { user, system } = process.cpuUsage(start);
    return user + system;
  };
  await run(WARM_UP_CALLS);
  const elapsed = await run(CALLS);
  if (simulator && seen !== WARM_UP_CALLS + CALLS) throw new Error("A frame was not shown");
  return elapsed / CALLS;
}

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

const [mode, ...rest] = process.argv.slice(2);
if (mode === "--one") {
  const [dist, name] = rest;
  console.log(await measure(dist, EXCHANGES[name]));
  process.exit(0);
}
const runs = Number(mode ?? 5);
const dist = resolve(rest[0] ?? built);
if (!Number.isInteger(runs) || runs < 1) throw new Error("Expected a number of runs from 1");
if (!existsSync(dist)) throw new Error("Build the package first: bun run build");
console.log("| Exchange | µs a CALL |\n| --- | --- |");
for (const name of Object.keys(EXCHANGES)) {
  const timings = Array.from({ length: runs }, () =>
    Number(execFileSync(process.execPath, [self, "--one", dist, name], { encoding: "utf8" })),
  );
  console.log(`| ${name} | ${median(timings).toFixed(1)} |`);
}
