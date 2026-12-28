// Measures the hot paths of the built SDK on representative messages (#140):
// decode, encode, validation (next to Ajv standalone code, under the same schemas,
// formats and `allErrors: true`), a CALL and its reply over a memory link and
// over a loopback WebSocket, the SOAP codec, and the cold start. Run by hand, after
// `bun run build`, with the runtime to measure (Node or Bun):
//   node scripts/benchmark-hot-paths.mjs [rounds] [--baseline <checkout>]
// `rounds` is 5 by default. `--baseline` names another built checkout: its processes
// alternate with those of this one, and the tables show before, after and the ratio.
// Each round runs in its own processes. The tables show medians over the rounds, then
// the best round and the spread. JSON.parse, JSON.stringify and Ajv are the same code
// before and after: how far their ratio is from 1 is the noise of the run.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism, cpus } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GCProfiler } from "node:v8";

const self = fileURLToPath(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const bun = process.versions.bun;

const WARM_UP_MS = 100;
const SAMPLES = 9;
const SAMPLE_MS = 8;
/** Bytes of one allocation run, kept under the young generation: no collection should run. */
const ALLOCATION_BYTES = 32 * 2 ** 20;
const YOUNG_GENERATION_MIB = 128;
/** Sessions that call at once over the loopback WebSocket, and the calls of each. */
const SOCKET_SESSIONS = 50;
const SOCKET_CALLS = 200;

const at = (minute) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const list = (length, item) => Array.from({ length }, (_, index) => item(index));

const sampled16 = (minute) => ({
  timestamp: at(minute),
  sampledValue: [
    { value: String(1000 + minute), measurand: "Energy.Active.Import.Register", unit: "Wh" },
    { value: "7360", context: "Sample.Periodic", measurand: "Power.Active.Import", unit: "W" },
    ...["L1", "L2", "L3"].map((phase) => ({
      value: "16.1",
      measurand: "Current.Import",
      phase,
      unit: "A",
    })),
  ],
});
const transactionEvent = {
  eventType: "Updated",
  timestamp: at(1),
  triggerReason: "MeterValuePeriodic",
  seqNo: 4,
  transactionInfo: { transactionId: "0f8fad5b-d9cb-469f-a165-70867728950e" },
  evse: { id: 1, connectorId: 1 },
  meterValue: [
    {
      timestamp: at(1),
      sampledValue: [
        {
          value: 1234.5,
          measurand: "Energy.Active.Import.Register",
          unitOfMeasure: { unit: "Wh", multiplier: 0 },
        },
        { value: 7360, measurand: "Power.Active.Import", unitOfMeasure: { unit: "W" } },
      ],
    },
  ],
};

/** The messages measured. The invalid one breaks three rules, two of them nested. */
const MESSAGES = {
  "Heartbeat 1.6": { version: "1.6", action: "Heartbeat", payload: {} },
  "MeterValues 1.6": {
    version: "1.6",
    action: "MeterValues",
    payload: { connectorId: 1, transactionId: 1, meterValue: [sampled16(1)] },
  },
  "SetChargingProfile 1.6, 24 periods": {
    version: "1.6",
    action: "SetChargingProfile",
    payload: {
      connectorId: 1,
      csChargingProfiles: {
        chargingProfileId: 1,
        stackLevel: 0,
        chargingProfilePurpose: "TxDefaultProfile",
        chargingProfileKind: "Absolute",
        chargingSchedule: {
          startSchedule: at(0),
          chargingRateUnit: "A",
          chargingSchedulePeriod: list(24, (index) => ({
            startPeriod: index * 3600,
            limit: (61 + index) / 10,
          })),
        },
      },
    },
  },
  "TransactionEvent 2.0.1": {
    version: "2.0.1",
    action: "TransactionEvent",
    payload: transactionEvent,
  },
  "TransactionEvent 2.0.1, invalid": {
    version: "2.0.1",
    action: "TransactionEvent",
    payload: {
      ...transactionEvent,
      seqNo: "4",
      triggerReason: "Unknown",
      evse: { connectorId: 1 },
    },
    invalid: true,
  },
  "NotifyReport 2.0.1, 100 variables": {
    version: "2.0.1",
    action: "NotifyReport",
    payload: {
      requestId: 1,
      generatedAt: at(0),
      seqNo: 0,
      tbc: true,
      reportData: list(100, (index) => ({
        component: { name: "EVSE", evse: { id: 1 + (index % 4) } },
        variable: { name: `Variable${index}` },
        variableAttribute: [{ type: "Actual", value: String(index), mutability: "ReadOnly" }],
        variableCharacteristics: { dataType: "integer", supportsMonitoring: false },
      })),
    },
  },
};

/** Of an even number of values, the mean of the two in the middle. */
function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  return (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
}
const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

const importFrom = (checkout, path) => import(pathToFileURL(resolve(checkout, path)).href);
const sdk = (checkout, path) => importFrom(checkout, `packages/sdk/dist/${path}.js`);
const setOf = async (checkout, version) =>
  (await sdk(checkout, `validation/v${version.replaceAll(".", "")}`)).schemas;

/** Keeps the results alive, so that no call is optimized away. */
let sink;

function repeat(operation, count) {
  for (let index = 0; index < count; index += 1) sink = operation();
}

/**
 * How much the heap grew over some runs. That is what they allocated only while nothing is
 * collected, so undefined when a collection ran.
 */
function allocated(operation, runs) {
  globalThis.gc();
  const profiler = new GCProfiler();
  profiler.start();
  const before = process.memoryUsage().heapUsed;
  repeat(operation, runs);
  const grown = process.memoryUsage().heapUsed - before;
  return profiler.stop().statistics.length === 0 ? grown : undefined;
}

/** The bytes one call allocates, from as many runs as fit without a collection. */
function bytesOf(operation) {
  const sizing = allocated(operation, 100) ?? 0;
  let runs = Math.max(1, Math.min(100_000, Math.floor((ALLOCATION_BYTES * 100) / (sizing || 1))));
  for (; runs >= 1; runs = Math.floor(runs / 2)) {
    const bytes = allocated(operation, runs);
    if (bytes !== undefined) return bytes / runs;
  }
  throw new Error("A collection ran in every allocation run");
}

/**
 * Microseconds elapsed, those of the CPU of the whole process, its compiler and collector
 * threads included, and, under Node, the bytes allocated by one call.
 */
function measure(operation) {
  let count = 1;
  const start = performance.now();
  while (performance.now() - start < WARM_UP_MS) {
    const begin = performance.now();
    repeat(operation, count);
    if (performance.now() - begin < SAMPLE_MS) count *= 2;
  }
  const cpu = process.cpuUsage();
  const wall = median(
    Array.from({ length: SAMPLES }, () => {
      const begin = performance.now();
      repeat(operation, count);
      return ((performance.now() - begin) * 1000) / count;
    }),
  );
  const { user, system } = process.cpuUsage(cpu);
  const result = { wall, cpu: (user + system) / (SAMPLES * count) };
  return bun === undefined ? { ...result, bytes: bytesOf(operation) } : result;
}

async function measureCodec(checkout) {
  const { decodeFrame, encodeFrame } = await sdk(checkout, "wire/index");
  const { createValidator } = await sdk(checkout, "validation/index");
  // The reference and its options are those of the differential test.
  const { declaredDraft, loadStandalone, standaloneCode } = await importFrom(
    root,
    "packages/sdk/test/differential/ajv-reference.ts",
  );
  const operations = [];
  for (const [name, { version, action, payload, invalid = false }] of Object.entries(MESSAGES)) {
    const schemas = await setOf(checkout, version);
    const validator = createValidator({ version, schemas });
    const schema = schemas.request[action];
    const ajv = loadStandalone(standaloneCode(schema, declaredDraft(schema)));
    const frame = [2, "0f8fad5b-d9cb-469f-a165-70867728950e", action, payload];
    const text = JSON.stringify(frame);
    const encoded = encodeFrame(frame, { version });
    if (!encoded.ok || encoded.raw !== text) throw new Error(`${name}: not encoded as expected`);
    if (validator.validate(action, "request", payload).ok === invalid || ajv(payload) === invalid) {
      throw new Error(`${name}: not the expected verdict`);
    }
    operations.push(
      [name, "JSON.parse", () => JSON.parse(text)],
      [name, "decodeFrame", () => decodeFrame(text, { version })],
      [name, "JSON.stringify", () => JSON.stringify(frame)],
      [name, "encodeFrame", () => encodeFrame(frame, { version })],
      [name, "validate", () => validator.validate(action, "request", payload)],
      [name, "Ajv standalone", () => ajv(payload)],
    );
  }
  // Every operation on every message first: a process that handles one shape only
  // would measure code that no application runs.
  for (const [, , operation] of operations) repeat(operation, 200);
  return operations.map(([name, label, operation]) => [name, label, measure(operation)]);
}

async function measureSoap(checkout) {
  const { decodeSoap, encodeSoapRequest } = await importFrom(
    checkout,
    "packages/soap/dist/index.js",
  );
  const { dialect } = await importFrom(checkout, "packages/soap/dist/v16.js");
  const operations = [];
  for (const [name, { version, action, payload }] of Object.entries(MESSAGES)) {
    if (version !== "1.6") continue;
    const sender = action === "SetChargingProfile" ? "csms" : "station";
    const addressing = { messageId: "urn:uuid:1", to: "https://peer.example/ocpp" };
    const request = { sender, action, chargeBoxIdentity: "CP1", payload, addressing };
    const encoded = encodeSoapRequest(dialect, request);
    if (!encoded.ok) throw new Error(`${name}: ${JSON.stringify(encoded)}`);
    const role = sender === "station" ? "csms" : "station";
    if (!decodeSoap(dialect, encoded.value, { role }).ok) throw new Error(`${name}: not decoded`);
    operations.push(
      [name, "encodeSoapRequest", () => encodeSoapRequest(dialect, request)],
      [name, "decodeSoap", () => decodeSoap(dialect, encoded.value, { role })],
    );
  }
  for (const [, , operation] of operations) repeat(operation, 200);
  return operations.map(([name, label, operation]) => [name, label, measure(operation)]);
}

const ANSWERS = { Heartbeat: () => ({ currentTime: at(0) }), MeterValues: () => ({}) };
const CALLS = ["Heartbeat 1.6", "MeterValues 1.6"];

async function endpoints(checkout) {
  const rpc = await sdk(checkout, "rpc/index");
  const schemas = await setOf(checkout, "1.6");
  const offers = [rpc.defineOffer({ version: "1.6", binding: "json", schemas })];
  const answer = (session) => {
    for (const [action, handler] of Object.entries(ANSWERS)) rpc.onCall(session, action, handler);
  };
  return { rpc, station: rpc.createStation({ offers }), csms: rpc.createCsms({ offers }), answer };
}

async function succeed(operation) {
  const result = await operation;
  if (!result.ok) throw new Error(`The CALL failed: ${result.error.kind}`);
}

/** Microseconds of a CALL and its reply, one at a time, both sides in this process. */
async function measureSession(checkout) {
  const { connectMemory } = await sdk(checkout, "transports/memory");
  const { rpc, station, csms, answer } = await endpoints(checkout);
  const connected = connectMemory(station, csms);
  if (!connected.ok) throw new Error(connected.error.kind);
  answer(connected.value.csms);
  const rows = [];
  for (const name of [...CALLS, ...CALLS]) {
    const { action, payload } = MESSAGES[name];
    const once = async (count) => {
      for (let index = 0; index < count; index += 1) {
        await succeed(rpc.call(connected.value.station, action, payload));
      }
    };
    await once(1500);
    const samples = [];
    const cpu = process.cpuUsage();
    for (let sample = 0; sample < SAMPLES; sample += 1) {
      const begin = performance.now();
      await once(300);
      samples.push(((performance.now() - begin) * 1000) / 300);
    }
    const { user, system } = process.cpuUsage(cpu);
    rows.push([
      name,
      "CALL and reply, memory",
      { wall: median(samples), cpu: (user + system) / (SAMPLES * 300) },
    ]);
  }
  // The first pass over the messages warms the second one up.
  return rows.slice(CALLS.length);
}

/** The listener of `csms` on a loopback port, `ws` under Node and `Bun.serve` under Bun. */
async function listen(transport, csms, onConnection, WebSocketServer) {
  if (bun !== undefined) {
    const server = transport.bunServerAdapter();
    transport.listenWebSocket(csms, { server, onConnection });
    return globalThis.Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: server.fetch,
      websocket: server.websocket,
    }).port;
  }
  const { createServer } = await import("node:http");
  const http = createServer();
  transport.listenWebSocket(csms, {
    server: transport.wsServerAdapter(WebSocketServer, http),
    onConnection,
  });
  await new Promise((done) => http.listen(0, "127.0.0.1", done));
  return http.address().port;
}

/** MeterValues of many stations at once: calls per second and latency, one process. */
async function measureSocket(checkout) {
  const transport = await sdk(checkout, "transports/websocket/index");
  const { rpc, station, csms, answer } = await endpoints(checkout);
  const ws =
    bun === undefined && createRequire(resolve(checkout, "packages/sdk/package.json"))("ws");
  const client = ws ? transport.wsClient(ws) : transport.globalClient();
  const onConnection = ({ session }) => answer(session);
  const port = await listen(transport, csms, onConnection, ws.WebSocketServer);
  const sessions = await Promise.all(
    list(SOCKET_SESSIONS, async (index) => {
      const url = `ws://127.0.0.1:${port}/ocpp`;
      const identity = `CP${index}`;
      const connected = await transport.connectWebSocket(station, { url, identity, client });
      if (!connected.ok) throw new Error(connected.error.kind);
      return connected.value.session;
    }),
  );
  const { action, payload } = MESSAGES["MeterValues 1.6"];
  const run = async (calls) => {
    const latencies = [];
    const begin = performance.now();
    const cpu = process.cpuUsage();
    await Promise.all(
      sessions.map(async (session) => {
        for (let index = 0; index < calls; index += 1) {
          const start = performance.now();
          await succeed(rpc.call(session, action, payload));
          latencies.push(performance.now() - start);
        }
      }),
    );
    const { user, system } = process.cpuUsage(cpu);
    const seconds = (performance.now() - begin) / 1000;
    latencies.sort((a, b) => a - b);
    return {
      rate: latencies.length / seconds,
      cpu: (user + system) / latencies.length,
      p50: quantile(latencies, 0.5),
      p95: quantile(latencies, 0.95),
      p99: quantile(latencies, 0.99),
    };
  };
  await run(SOCKET_CALLS / 4);
  return run(SOCKET_CALLS);
}

/** Milliseconds, in a new process: the imports, then the first message of each kind. */
async function measureCold(checkout) {
  const start = performance.now();
  const { decodeFrame, encodeFrame } = await sdk(checkout, "wire/index");
  const { createValidator } = await sdk(checkout, "validation/index");
  const sets = { 1.6: await setOf(checkout, "1.6"), "2.0.1": await setOf(checkout, "2.0.1") };
  const imported = performance.now();
  for (const { version, action, payload } of Object.values(MESSAGES)) {
    const validator = createValidator({ version, schemas: sets[version] });
    const encoded = encodeFrame([2, "1", action, payload], { version });
    sink = validator.validate(action, "request", decodeFrame(encoded.raw, { version }).frame[3]);
  }
  return { imports: imported - start, first: performance.now() - imported };
}

const SECTIONS = {
  codec: measureCodec,
  soap: measureSoap,
  session: measureSession,
  socket: measureSocket,
  cold: measureCold,
};

/** The sections of each checkout, in processes that alternate. */
function collect(checkouts, rounds) {
  const flags = bun === undefined ? ["--expose-gc"] : [];
  if (bun === undefined) {
    flags.push(
      `--min-semi-space-size=${YOUNG_GENERATION_MIB}`,
      `--max-semi-space-size=${YOUNG_GENERATION_MIB}`,
    );
  }
  const samples = checkouts.map(() => ({}));
  for (let round = 0; round < rounds; round += 1) {
    for (const section of Object.keys(SECTIONS)) {
      // The young generation of the default size for what is not counted in bytes.
      const own = section === "codec" || section === "soap" ? flags : [];
      const order = checkouts.map((_, index) => index);
      if (round % 2 === 1) order.reverse();
      for (const index of order) {
        const output = execFileSync(process.execPath, [
          ...own,
          self,
          "--measure",
          section,
          checkouts[index],
        ]);
        (samples[index][section] ??= []).push(JSON.parse(output));
      }
    }
  }
  return samples;
}

const line = (cells) => `| ${cells.join(" | ")} |`;
const table = (head, rows, left) => [
  line(head),
  line(head.map((_, index) => (index < left ? "---" : "---:"))),
  ...rows.map(line),
  "",
];
const digits = (value) => value.toFixed(value < 10 ? 2 : value < 100 ? 1 : 0);

/** A value of each checkout, then the ratio of the second one when there are two. */
function compared(values) {
  const shown = values.map(digits);
  return values.length === 1 ? shown : [...shown, `×${(values[1] / values[0]).toFixed(2)}`];
}

const medians = (samples, pick) => compared(samples.map((runs) => median(runs.map(pick))));

/** The best round of each checkout, then the spread of the last one: its slowest over it. */
function supplement(samples, pick, best = Math.min) {
  const values = samples.at(-1).map(pick);
  return [
    ...compared(samples.map((runs) => best(...runs.map(pick)))),
    `×${(Math.max(...values) / Math.min(...values)).toFixed(2)}`,
  ];
}

function report(rounds, baseline) {
  const checkouts = baseline === undefined ? [root] : [resolve(baseline), root];
  const samples = collect(checkouts, rounds);
  const of = (section) => samples.map((sample) => sample[section]);
  const heads = (unit) =>
    baseline === undefined ? [unit] : [`Before, ${unit}`, `After, ${unit}`, "Ratio"];
  const timed = ["codec", "soap", "session"].flatMap((section) =>
    of(section)[0][0].map(([name, label], row) => {
      const read = (field) => (run) => run[row][2][field];
      const bytes = of(section)[0][0][row][2].bytes;
      return [
        name,
        label,
        ...medians(of(section), read("wall")),
        ...medians(of(section), read("cpu")),
        ...(bytes === undefined
          ? heads("").map(() => "")
          : medians(of(section), (run) => run[row][2].bytes / 1024)),
        ...supplement(of(section), read("wall")),
      ];
    }),
  );
  const rows = (section, fields) =>
    Object.entries(fields).map(([field, label]) => [
      label,
      ...medians(of(section), (run) => run[field]),
      ...supplement(of(section), (run) => run[field], field === "rate" ? Math.max : Math.min),
    ]);
  const cpu = cpus()[0]?.model ?? "unknown processor";
  console.log(
    [
      `${bun === undefined ? `Node ${process.version}` : `Bun ${bun}`}, ${process.platform} ${process.arch}, ${cpu}, ${availableParallelism()} CPUs, medians of ${rounds} rounds.`,
      "CPU is that of the whole process, runtime threads included. The spread is the slowest round over the fastest one.",
      "",
      ...table(
        [
          "Message",
          "Operation",
          ...heads("µs"),
          ...heads("process CPU µs"),
          ...heads("KiB allocated"),
          ...heads("best round, µs"),
          "Spread",
        ],
        timed,
        2,
      ),
      `${SOCKET_SESSIONS} stations that send ${SOCKET_CALLS} MeterValues 1.6 each over a loopback WebSocket, both sides in one process:`,
      "",
      ...table(
        ["Measure", ...heads("median"), ...heads("best round"), "Spread"],
        rows("socket", {
          rate: "CALLs per second",
          cpu: "Process CPU µs per CALL",
          p50: "Latency p50, ms",
          p95: "Latency p95, ms",
          p99: "Latency p99, ms",
        }),
        1,
      ),
      "Cold start, in a new process:",
      "",
      ...table(
        ["Measure", ...heads("ms"), ...heads("best round, ms"), "Spread"],
        rows("cold", {
          imports: "Import the codec, the validator and the 1.6 and 2.0.1 schemas",
          first: `First encoding, decoding and validation of ${Object.keys(MESSAGES).length} messages`,
        }),
        1,
      ),
    ].join("\n"),
  );
}

const args = process.argv.slice(2);
if (args[0] === "--measure") {
  console.log(JSON.stringify(await SECTIONS[args[1]](args[2])));
  // The listener and the sessions stay open.
  process.exit(sink === args ? 1 : 0);
} else {
  const flag = args.indexOf("--baseline");
  const baseline = flag === -1 ? undefined : args.splice(flag, 2)[1];
  const rounds = Number(args[0] ?? 5);
  if (!Number.isInteger(rounds) || rounds < 1 || args.length > 1 || (flag !== -1 && !baseline)) {
    throw new TypeError("Usage: [rounds] [--baseline <checkout>], rounds a positive integer");
  }
  for (const checkout of baseline === undefined ? [root] : [root, baseline]) {
    if (!existsSync(resolve(checkout, "packages/soap/dist/index.js"))) {
      throw new Error(`Run \`bun run build\` first in ${checkout}`);
    }
  }
  report(rounds, baseline);
}
