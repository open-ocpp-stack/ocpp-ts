// Measures a CSMS of the built SDK under many connections: memory per connection, CALLs
// per second and latency, what a hostile or stalled station makes it hold, and what a
// stream of events costs. Run by hand, after `bun run build`, with the runtime to measure
// (Node or Bun):
//   node scripts/benchmark-load.mjs [rounds] [section ...]
// `rounds` is 3 by default, and the sections all of `SECTIONS`. The CSMS runs in a
// process of its own, and the stations in another, over a loopback WebSocket: they are
// sockets of `ws` without the SDK, so the figures of the CSMS are its own. A `plain` CSMS,
// which answers with a fixed text and checks nothing, gives what the sockets alone cost.
// The tables show the median over the rounds, and the extremes.
import { fork } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { availableParallelism, cpus } from "node:os";
import { fileURLToPath } from "node:url";

const self = fileURLToPath(import.meta.url);
const bun = process.versions.bun;
const { WebSocket, WebSocketServer } = createRequire(
  new URL("../packages/sdk/package.json", import.meta.url),
)("ws");
const sdk = (path) => import(new URL(`../packages/sdk/dist/${path}.js`, import.meta.url).href);

const MIB = 2 ** 20;
/** Bytes of the text of each big answer that a station does not read. */
const BIG = 100_000;
const now = "2026-01-01T00:00:00.000Z";
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
const list = (length, item) => Array.from({ length }, (_, index) => item(index));

const sampled = (measurand, unit, value, phase) => ({ value, measurand, unit, phase });
const meterValues = {
  connectorId: 1,
  transactionId: 1,
  meterValue: [
    {
      timestamp: now,
      sampledValue: [
        sampled("Energy.Active.Import.Register", "Wh", "12345"),
        sampled("Power.Active.Import", "W", "7360"),
        ...["L1", "L2", "L3"].map((phase) => sampled("Current.Import", "A", "16.1", phase)),
      ],
    },
  ],
};
const textOf = (action, payload) => {
  const tail = `,${JSON.stringify(action)},${JSON.stringify(payload)}]`;
  return (id) => `[2,"${id}"${tail}`;
};
const METER = textOf("MeterValues", meterValues);
const HEARTBEAT = textOf("Heartbeat", {});

// The CSMS process

async function plainCsms() {
  const http = createServer();
  const answer = (text) => `[3,"${/^\[2,"([^"]+)"/.exec(text)[1]}",{}]`;
  if (bun === undefined) {
    new WebSocketServer({ server: http, handleProtocols: () => "ocpp1.6" }).on("connection", (ws) =>
      ws.on("message", (data) => ws.send(answer(String(data)))),
    );
    await new Promise((done) => http.listen(0, "127.0.0.1", 4096, done));
    return { port: http.address().port, commands: {} };
  }
  const { port } = globalThis.Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request, server) =>
      server.upgrade(request, { headers: { "Sec-WebSocket-Protocol": "ocpp1.6" } })
        ? undefined
        : new Response(null, { status: 400 }),
    websocket: { message: (ws, text) => void ws.send(answer(String(text))) },
  });
  return { port, commands: {} };
}

async function sdkCsms({ limits, slowMs, keep }) {
  const [rpc, transport, { schemas }] = await Promise.all([
    sdk("rpc/index"),
    sdk("transports/websocket/index"),
    sdk("validation/v16"),
  ]);
  const csms = rpc.createCsms({
    offers: [rpc.defineOffer({ version: "1.6", binding: "json", schemas })],
  });
  const sessions = new Map();
  const counts = {};
  for (const type of ["overload", "queue-full", "limit"]) {
    rpc.onEvent(csms, type, ({ bound }) => {
      const key = `events: ${type}, ${bound}`;
      counts[key] = (counts[key] ?? 0) + 1;
    });
  }
  const big = "x".repeat(BIG);
  const onConnection = ({ session, identity }) => {
    // Kept only where needed: a session that the application holds is not collected.
    if (keep) sessions.set(identity, session);
    rpc.onCall(session, "Heartbeat", () => ({ currentTime: now }));
    rpc.onCall(session, "MeterValues", async () => {
      if (slowMs > 0) await pause(slowMs);
      return {};
    });
    rpc.onCall(session, "DataTransfer", () => ({ status: "Accepted", data: big }));
  };
  let stream;
  const commands = {
    counts: () => counts,
    /** Submits CALLs to a station that never answers, and gives how they ended. */
    async callMute({ identity, calls, responseMs }) {
      const session = sessions.get(identity);
      const outcomes = await Promise.all(
        list(calls, () =>
          rpc.call(session, "ClearCache", {}, { deadlines: { responseMs, queueMs: responseMs } }),
        ),
      );
      const ended = {};
      for (const { ok, error } of outcomes) {
        const kind = ok ? "ok" : error.kind;
        ended[kind] = (ended[kind] ?? 0) + 1;
      }
      return ended;
    },
    /** A stream that nothing reads. */
    stream: () => void (stream = rpc.events(csms, { buffer: 1024 })),
    dropped: () => stream.dropped,
  };
  if (bun !== undefined) {
    const server = transport.bunServerAdapter();
    transport.listenWebSocket(csms, { server, onConnection, limits });
    const { fetch, websocket } = server;
    const { port } = globalThis.Bun.serve({ port: 0, hostname: "127.0.0.1", fetch, websocket });
    return { port, commands };
  }
  const http = createServer();
  const server = transport.wsServerAdapter(WebSocketServer, http);
  transport.listenWebSocket(csms, { server, onConnection, limits });
  await new Promise((done) => http.listen(0, "127.0.0.1", 4096, done));
  return { port: http.address().port, commands };
}

/** The memory once nothing is left to collect, and the CPU time so far, in microseconds. */
async function usage() {
  for (let pass = 0; pass < 3; pass += 1) {
    if (bun === undefined) globalThis.gc();
    else globalThis.Bun.gc(true);
    await pause(30);
  }
  const { heapUsed, external, rss } = process.memoryUsage();
  return { heap: heapUsed + external, rss, ...cpuTime() };
}
function cpuTime() {
  const { user, system } = process.cpuUsage();
  return { cpu: user + system, at: performance.now() };
}

/** Tells the driver `ready`, then answers its commands. A command that throws ends the process. */
function serve(commands, ready) {
  const answer = async ({ command, given }) => {
    process.send({ value: (await commands[command](given ?? {})) ?? null });
  };
  process.on("message", (message) => void answer(message));
  process.send({ value: ready });
}

async function serveCsms(options) {
  const { port, commands } = await (options.plain ? plainCsms() : sdkCsms(options));
  let peak = 0;
  setInterval(() => (peak = Math.max(peak, process.memoryUsage.rss())), 20).unref();
  const all = { ...commands, usage, cpuTime, peak: () => peak };
  serve(all, port);
}

// The stations process

const stations = new Map();

function open(port, identity) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/${identity}`, "ocpp1.6");
  return new Promise((done) => {
    socket.once("open", () => {
      stations.set(identity, socket);
      done("open");
    });
    socket.once("unexpected-response", (_, response) => {
      response.resume();
      socket.terminate();
      done(String(response.statusCode));
    });
    socket.on("error", (error) => done(error.code ?? error.message));
  });
}

/** One CALL at a time: its milliseconds. */
async function exchange(socket, text) {
  const begin = performance.now();
  const reply = once(socket, "message");
  socket.send(text);
  await reply;
  return performance.now() - begin;
}

let nextId = 0;
const idOf = () => `i${(nextId += 1)}`;
const latency = (times) => {
  const sorted = times.toSorted((a, b) => a - b);
  return { p50: quantile(sorted, 0.5), p99: quantile(sorted, 0.99) };
};

const stationCommands = {
  /** Opens stations, `width` at a time: how the attempts ended. */
  async open({ port, from = 0, count, width = 32 }) {
    const ended = {};
    let next = from;
    const worker = async () => {
      while (next < from + count) {
        const outcome = await open(port, `CP${(next += 1) - 1}`);
        ended[outcome] = (ended[outcome] ?? 0) + 1;
      }
    };
    await Promise.all(list(Math.min(width, count), worker));
    return ended;
  },
  async close() {
    const closing = [...stations.values()].map((socket) => {
      const closed = once(socket, "close");
      socket.close(1000);
      return closed;
    });
    await Promise.all(closing);
    stations.clear();
  },
  /** Each station calls `calls` times, one at a time. */
  async calls({ calls }) {
    const times = [];
    const begin = performance.now();
    await Promise.all(
      [...stations.values()].map(async (socket) => {
        for (let call = 0; call < calls; call += 1)
          times.push(await exchange(socket, METER(idOf())));
      }),
    );
    return { rate: (times.length * 1000) / (performance.now() - begin), ...latency(times) };
  },
  /** CALLs at a steady rate over the stations, for `ms`. */
  async paced({ rate, ms }) {
    const sockets = [...stations.values()];
    const times = [];
    const pending = [];
    const begin = performance.now();
    for (let sent = 0; performance.now() - begin < ms; await pause(1)) {
      for (const due = ((performance.now() - begin) * rate) / 1000; sent < due; sent += 1) {
        const socket = sockets[sent % sockets.length];
        pending.push(exchange(socket, METER(idOf())).then((time) => times.push(time)));
      }
    }
    await Promise.all(pending);
    return { rate: (times.length * 1000) / (performance.now() - begin), ...latency(times) };
  },
  /** One station sends `count` CALLs without waiting, while another one calls in turn. */
  async flood({ count }) {
    const [flooder, neighbour] = stations.values();
    const replies = { answered: 0, refused: 0 };
    let last = 0;
    flooder.on("message", (data) => {
      last = performance.now();
      if (String(data).startsWith("[3")) replies.answered += 1;
      else replies.refused += 1;
    });
    const times = [];
    let flooding = true;
    const calling = (async () => {
      while (flooding) times.push(await exchange(neighbour, HEARTBEAT(idOf())));
    })();
    for (let sent = 0; sent < count; sent += 1) {
      flooder.send(METER(idOf()));
      if (sent % 500 === 499) await pause(0);
    }
    const missing = () => count - replies.answered - replies.refused;
    // A CALL may have no answer: one second without any ends the wait.
    last = performance.now();
    while (missing() > 0 && performance.now() - last < 1000) await pause(20);
    flooding = false;
    await calling;
    return { ...replies, missing: missing(), ...latency(times) };
  },
  /** A station that stops reading and asks for big answers, for at most `ms`. */
  async stall({ count, ms }) {
    const [socket] = stations.values();
    const text = textOf("DataTransfer", { vendorId: "bench" });
    socket.pause();
    for (let sent = 0; sent < count && socket.readyState === WebSocket.OPEN; sent += 1) {
      socket.send(text(idOf()));
      if (sent % 10 === 9) await pause(1);
    }
    await pause(ms);
    socket.terminate();
    stations.clear();
  },
};

// The driver

async function start(role, options = {}) {
  const flags = bun === undefined ? ["--expose-gc"] : [];
  const child = fork(self, [role, JSON.stringify(options)], { execArgv: flags });
  const exited = once(child, "exit").then(([code]) => {
    throw new Error(`The ${role} process ended: ${code}`);
  });
  // Handled by the races below, if any is running.
  exited.catch(() => {});
  const next = async () => {
    const [{ value }] = await Promise.race([once(child, "message"), exited]);
    return value;
  };
  const ready = await next();
  return {
    ready,
    ask(command, given) {
      const value = next();
      child.send({ command, given });
      return value;
    },
    stop: () => child.kill("SIGKILL"),
  };
}

/** Runs `scenario` on a new CSMS and new stations. */
async function run(options, scenario) {
  const csms = await start("csms", options);
  const peers = await start("stations");
  try {
    return await scenario(csms, peers, csms.ready);
  } finally {
    csms.stop();
    peers.stop();
  }
}

const KINDS = [
  ["plain sockets", { plain: true }],
  ["SDK", {}],
];
const perConnection = (after, before, count, key) => (after[key] - before[key]) / count / 1024;

const SECTIONS = {
  "Memory per connection": async (rows) => {
    const count = 2000;
    for (const [kind, options] of KINDS) {
      await run(options, async (csms, peers, port) => {
        // The first connections load and compile what the next ones share.
        await peers.ask("open", { port, count: 50 });
        await peers.ask("calls", { calls: 20 });
        await peers.ask("close");
        const before = await csms.ask("usage");
        await peers.ask("open", { port, count });
        const opened = await csms.ask("usage");
        const add = (what, usage) => {
          rows(`${kind}, ${what}`, "KiB heap", perConnection(usage, before, count, "heap"));
          rows(`${kind}, ${what}`, "KiB RSS", perConnection(usage, before, count, "rss"));
        };
        add(`${count} open and idle`, opened);
        await peers.ask("calls", { calls: 50 });
        add("after 50 CALLs each", await csms.ask("usage"));
        await peers.ask("close");
        await pause(200);
        add("all closed", await csms.ask("usage"));
      });
    }
  },
  "Reconnections: heap left, in MiB over the start": async (rows) => {
    await run({}, async (csms, peers, port) => {
      const cycle = async () => {
        await peers.ask("open", { port, count: 500 });
        await peers.ask("calls", { calls: 4 });
        await peers.ask("close");
        await pause(100);
      };
      await cycle();
      const { heap } = await csms.ask("usage");
      for (let round = 1; round <= 20; round += 1) {
        await cycle();
        if (round % 10 !== 0) continue;
        const { heap: left } = await csms.ask("usage");
        rows(`${round * 500} reconnections of 500 stations`, "MiB heap", (left - heap) / MIB);
      }
    });
  },
  "Throughput: each station calls again once answered": async (rows) => {
    for (const [kind, options] of KINDS) {
      for (const count of [100, 1000, 4000]) {
        await run(options, async (csms, peers, port) => {
          await peers.ask("open", { port, count });
          const calls = Math.ceil(20_000 / count);
          await peers.ask("calls", { calls });
          const begin = await csms.ask("cpuTime");
          const { rate, p50, p99 } = await peers.ask("calls", { calls });
          const end = await csms.ask("cpuTime");
          const name = `${kind}, ${count} stations`;
          rows(name, "CALLs/s", rate);
          rows(name, "CSMS CPU, µs/CALL", (end.cpu - begin.cpu) / (calls * count));
          rows(name, "p50 ms", p50);
          rows(name, "p99 ms", p99);
        });
      }
    }
  },
  "Steady rate, 1000 stations": async (rows) => {
    for (const rate of [100, 1000, 2500]) {
      await run({}, async (csms, peers, port) => {
        await peers.ask("open", { port, count: 1000 });
        await peers.ask("calls", { calls: 10 });
        const begin = await csms.ask("cpuTime");
        const result = await peers.ask("paced", { rate, ms: 3000 });
        const end = await csms.ask("cpuTime");
        const name = `${rate} CALLs/s asked`;
        rows(name, "CALLs/s", result.rate);
        rows(name, "% of a core", (end.cpu - begin.cpu) / 10 / (end.at - begin.at));
        rows(name, "p50 ms", result.p50);
        rows(name, "p99 ms", result.p99);
      });
    }
  },
  Saturation: async (rows) => {
    const grown = async (csms, before) => [
      ["peak MiB RSS", ((await csms.ask("peak")) - before.rss) / MIB],
      ["MiB heap left", ((await csms.ask("usage")).heap - before.heap) / MIB],
    ];
    const events = (name, counts) => {
      for (const [key, value] of Object.entries(counts)) rows(name, key, value);
    };
    await run({ slowMs: 20 }, async (csms, peers, port) => {
      const name = "20,000 CALLs sent at once, handler of 20 ms";
      await peers.ask("open", { port, count: 2 });
      const before = await csms.ask("usage");
      const { answered, refused, missing, p50, p99 } = await peers.ask("flood", { count: 20_000 });
      events(name, { answered, "refused by CALLERROR": refused, "without an answer": missing });
      rows(name, "other station p50 ms", p50);
      rows(name, "other station p99 ms", p99);
      for (const [key, value] of await grown(csms, before)) rows(name, key, value);
      events(name, await csms.ask("counts"));
    });
    await run({}, async (csms, peers, port) => {
      const name = "2,000 answers of 100 kB asked, none read";
      await peers.ask("open", { port, count: 1 });
      const before = await csms.ask("usage");
      await peers.ask("stall", { count: 2000, ms: 2000 });
      await pause(200);
      for (const [key, value] of await grown(csms, before)) rows(name, key, value);
      events(name, await csms.ask("counts"));
    });
    await run({ keep: true }, async (csms, peers, port) => {
      const name = "10,000 CALLs to a station that never answers";
      await peers.ask("open", { port, count: 1 });
      const before = await csms.ask("usage");
      const given = { identity: "CP0", calls: 10_000, responseMs: 100 };
      events(name, await csms.ask("callMute", given));
      for (const [key, value] of await grown(csms, before)) rows(name, key, value);
    });
    await run({}, async (csms, peers, port) => {
      const name = "2,000 stations that connect at once";
      const before = await csms.ask("usage");
      events(name, await peers.ask("open", { port, count: 2000, width: 2000 }));
      for (const [key, value] of await grown(csms, before)) rows(name, key, value);
    });
  },
  "A stream of events that nothing reads, 100 stations": async (rows) => {
    for (const streamed of [false, true]) {
      await run({}, async (csms, peers, port) => {
        if (streamed) await csms.ask("stream");
        await peers.ask("open", { port, count: 100 });
        await peers.ask("calls", { calls: 100 });
        const begin = await csms.ask("cpuTime");
        await peers.ask("calls", { calls: 200 });
        const end = await csms.ask("cpuTime");
        const name = streamed ? "with the stream, full" : "without";
        rows(name, "CSMS CPU, µs/CALL", (end.cpu - begin.cpu) / 20_000);
        if (streamed) rows(name, "events dropped", await csms.ask("dropped"));
      });
    }
  },
};

const digits = (value) => {
  if (Number.isInteger(value) || Math.abs(value) >= 100)
    return Math.round(value).toLocaleString("en");
  return value.toFixed(Math.abs(value) < 10 ? 2 : 1);
};

async function main() {
  const [rounds = "3", ...names] = process.argv.slice(2);
  const chosen = Object.entries(SECTIONS).filter(
    ([title]) => names.length === 0 || names.some((name) => title.startsWith(name)),
  );
  const found = new Map(chosen.map(([title]) => [title, new Map()]));
  for (let round = 0; round < Number(rounds); round += 1) {
    for (const [title, section] of chosen) {
      await section((name, measure, value) => {
        const key = JSON.stringify([name, measure]);
        const values = found.get(title).get(key) ?? [];
        found.get(title).set(key, [...values, value]);
      });
    }
  }
  const runtime = bun === undefined ? `Node.js ${process.versions.node}` : `Bun ${bun}`;
  console.log(`${runtime}, ${cpus()[0].model}, ${availableParallelism()} CPUs, ${rounds} rounds`);
  for (const [title, rows] of found) {
    console.log(
      `\n### ${title}\n\n| Case | Measure | Median | Extremes |\n| --- | --- | ---: | ---: |`,
    );
    for (const [key, values] of rows) {
      const sorted = values.toSorted((a, b) => a - b);
      const [name, measure] = JSON.parse(key);
      const extremes = `${digits(sorted[0])} to ${digits(sorted.at(-1))}`;
      console.log(`| ${name} | ${measure} | ${digits(quantile(sorted, 0.5))} | ${extremes} |`);
    }
  }
}

const [role, options] = process.argv.slice(2);
if (role === "csms") await serveCsms(JSON.parse(options));
else if (role === "stations") serve(stationCommands, "ready");
else await main();
