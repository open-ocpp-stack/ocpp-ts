import { onCall } from "../../src/index.js";
import { acceptMemory, createMemoryLink } from "../../src/transports/memory.js";
import type { Endpoint, Offer, Transport } from "../../src/index.js";

/** Serves OCPP 1.6 to a client of the caller, on the transport returned. */
export function serve(csms: Endpoint<"csms", readonly [Offer<"1.6">]>): Transport {
  const link = createMemoryLink();
  const accepted = acceptMemory(csms, link, { version: "1.6", identity: "CP001" });
  if (!accepted.ok) throw new Error(accepted.error.kind);
  onCall(accepted.value, "Heartbeat", () => ({ currentTime: new Date().toISOString() }));
  // The client writes '[2,"1","Heartbeat",{}]' on it, and reads the reply there.
  return link.station;
}
