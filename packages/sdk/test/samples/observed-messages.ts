import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
} from "../../src/index.js";
import { schemas } from "../../src/validation/v16.js";

const offers = [defineOffer({ version: "1.6", binding: "json", schemas })] as const;
const stations = createStation({ offers });
const csmses = createCsms({ offers, observation: "raw", ids: { next: () => "42" } });
const connection = connectMemory(stations, csmses, { identity: "CP-001" });
if (!connection.ok) throw new Error(connection.error.kind);
const { station, csms } = connection.value;

const trace: string[] = [];
onEvent(csmses, "message-observed", ({ identity, direction, action, raw, verdict }) => {
  trace.push(`${identity} ${direction} ${action} ${verdict.kind} ${raw}`);
});
onCall(station, "ClearCache", () => ({ status: "Accepted" }));
await call(csms, "ClearCache", {});

// CP-001 outgoing ClearCache valid [2,"42","ClearCache",{}]
console.log(trace[0]);
// CP-001 incoming ClearCache valid [3,"42",{"status":"Accepted"}]
console.log(trace[1]);
