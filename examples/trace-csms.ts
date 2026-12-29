// A CSMS that writes the trace of its sessions, as Open OCPP Trace JSONL and
// without the content of the messages.
//
//   node examples/trace-csms.ts > trace.jsonl
//   bun examples/trace-csms.ts > trace.jsonl
//
// The station runs in the same process, over the memory transport: a real CSMS
// gives the same `csmses` endpoint to `listenWebSocket`.
import {
  call,
  createCsms,
  createStation,
  defineOffer,
  events,
  onCall,
} from "@open-ocpp-stack/ocpp-ts/rpc";
import { connectMemory } from "@open-ocpp-stack/ocpp-ts/transports/memory";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import { traceMessage } from "@open-ocpp-stack/ocpp-ts-trace";

// Node and Bun both have it: declared here, so that this file compiles
// without the types of either.
declare const process: {
  readonly argv: readonly string[];
  readonly stdout: { write(text: string): unknown };
};

const offers = [defineOffer({ version: "1.6", binding: "json", schemas })] as const;
const source = { role: "csms", binding: "json", version: "1.6" } as const;

/** Runs a short session and gives its trace to `write`, one line per message. */
export async function run(write: (line: string) => void): Promise<void> {
  const stations = createStation({ offers });
  const csmses = createCsms({ offers, observation: "metadata" });

  // The buffer belongs to the application: bounded, it drops events rather
  // than slow the sessions down, and `dropped` counts them.
  const observed = events(csmses, { buffer: 1024, types: ["message-observed"] });
  const written = (async () => {
    for await (const event of observed) {
      const traced = traceMessage(event, source);
      // What the format cannot represent is told, not invented.
      if (traced.ok) write(JSON.stringify(traced.record) + "\n");
      else console.error("not traced: " + traced.reason);
      // The last message of this example.
      if (event.action === "Reset" && event.messageType === 3) return;
    }
  })();

  const connection = connectMemory(stations, csmses, { identity: "CP-001" });
  if (!connection.ok) throw new Error(connection.error.kind);
  const { station, csms } = connection.value;
  onCall(csms, "BootNotification", () => ({
    status: "Accepted",
    currentTime: new Date().toISOString(),
    interval: 300,
  }));
  onCall(station, "Reset", () => ({ status: "Accepted" }));

  await call(station, "BootNotification", {
    chargePointVendor: "Example",
    chargePointModel: "Simulator",
  });
  // No handler: the CSMS answers with a CALLERROR.
  await call(station, "Authorize", { idTag: "TAG-1" });
  await call(csms, "Reset", { type: "Soft" });

  await written;
  if (observed.dropped > 0) console.error(observed.dropped + " messages dropped");
}

if (process.argv[1]?.endsWith("trace-csms.ts")) {
  await run((line) => void process.stdout.write(line));
}
