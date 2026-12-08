// Run by each consumer of the packed package, with the runtime under test: the
// compiled CSMS and station examples exchange a BootNotification over a
// loopback port, `ws` under Node and `Bun.serve` with the global WebSocket
// under Bun. Its own arguments go to the station: `--client global` runs it on
// the global WebSocket under Node. It prints what each process printed,
// without the port, and their exit codes. Both processes are killed if the
// exchange outlasts its bound.
import { spawn } from "node:child_process";

const boundMs = 30_000;
const children = [];
const bound = setTimeout(() => {
  for (const child of children) child.kill("SIGKILL");
  console.error("The WebSocket exchange did not end within " + boundMs + " ms");
  process.exit(1);
}, boundMs);

/** Runs an example; `onLine` sees each line of its output as it comes. */
function example(file, arguments_, onLine = () => {}) {
  const child = spawn(process.execPath, ["compiled/" + file, ...arguments_], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  const lines = [];
  let pending = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    const parts = (pending + chunk).split("\n");
    pending = parts.pop();
    for (const line of parts) {
      lines.push(line);
      onLine(line);
    }
  });
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => (errors += chunk));
  const ended = new Promise((resolve) =>
    child.on("close", (code) => resolve({ code, lines, errors })),
  );
  return { child, ended };
}

let listening;
const port = new Promise((resolve) => {
  listening = resolve;
});
const csms = example("websocket-csms.js", ["--once"], (line) => {
  const found = /ws:\/\/127\.0\.0\.1:(\d+)\/ocpp/.exec(line);
  if (found) listening(found[1]);
});
// A CSMS that ends before it listens: no station runs. The query of the URL
// must not reach what the station prints. No userinfo: `connectWebSocket`
// refuses it before any I/O (`url-userinfo`), credentials go through `security`.
const at = await Promise.race([port, csms.ended.then(() => undefined)]);
const stationUrl = "ws://127.0.0.1:" + at + "/ocpp?token=secret";
const station =
  at === undefined
    ? undefined
    : await example("websocket-station.js", ["--url", stationUrl, ...process.argv.slice(2)]).ended;
const ended = await csms.ended;
clearTimeout(bound);
const withoutPort = (line) => (at === undefined ? line : line.replaceAll(at, "<port>"));
const report = (run) =>
  run && { code: run.code, lines: run.lines.map(withoutPort), errors: run.errors };
console.log(JSON.stringify({ csms: report(ended), station: report(station) }));
