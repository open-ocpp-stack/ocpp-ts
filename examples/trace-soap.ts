// A SOAP CSMS that keeps the whole envelopes in its trace, as Open OCPP Trace JSONL.
//
//   node examples/trace-soap.ts > trace.jsonl
//   bun examples/trace-soap.ts > trace.jsonl
//
// `content: "raw"` keeps personal data: the application chooses it twice, on the
// endpoint and here. The station posts to the CSMS in the same process: a real one
// goes through the HTTP server of the application.
import { call, onCall, onEvent } from "@open-ocpp-stack/ocpp-ts/rpc";
import {
  createSoapCsms,
  createSoapStation,
  defineSoapOffer,
} from "@open-ocpp-stack/ocpp-ts-soap/transport";
import { traceMessage } from "@open-ocpp-stack/ocpp-ts-trace";

// Node and Bun both have it: declared here, so that this file compiles
// without the types of either.
declare const process: {
  readonly argv: readonly string[];
  readonly stdout: { write(text: string): unknown };
};

const bodyOf = (text: string) => new Blob([text]).stream() as ReadableStream<Uint8Array>;

/** Runs a short session and gives its trace to `write`, one line per message. */
export async function run(write: (line: string) => void): Promise<void> {
  const csms = createSoapCsms({
    offers: [defineSoapOffer()],
    observation: "raw",
    // For this example only: a real CSMS checks each of them.
    authenticate: () => ({}),
    authorizeIdentity: () => true,
    acceptCallback: () => false,
    onSession: (session) => {
      onCall(session, "BootNotification", () => ({
        status: "Accepted",
        currentTime: new Date().toISOString(),
        interval: 300,
      }));
    },
  });
  onEvent(csms.endpoint, "message-observed", (event) => {
    const traced = traceMessage(
      event,
      { role: "csms", binding: "soap", version: "1.6" },
      { content: "raw" },
    );
    if (traced.ok) write(JSON.stringify(traced.record) + "\n");
    else console.error("not traced: " + traced.reason);
  });

  const { session: station } = createSoapStation({
    offers: [defineSoapOffer()],
    identity: "CP-001",
    csmsUrl: "https://csms.example.com/ocpp",
    authenticate: () => true,
    fetch: async (_url, { method, headers, body }) => {
      const answer = await csms.handle({
        method,
        headers: new Headers(headers),
        body: bodyOf(body),
      });
      return {
        status: answer.status,
        headers: new Headers(answer.headers),
        body: bodyOf(answer.body ?? ""),
      };
    },
  });
  await call(station, "BootNotification", {
    chargePointVendor: "Example",
    chargePointModel: "Simulator",
  });
  // No handler: the CSMS answers with a Fault.
  await call(station, "Heartbeat", {});
  csms.close();
}

if (process.argv[1]?.endsWith("trace-soap.ts")) {
  await run((line) => void process.stdout.write(line));
}
