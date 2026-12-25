import { createCsms, createStation, defineOffer, onCall } from "../../src/index.js";
import { onInvalidCall, submitUnchecked } from "../../src/rpc/testing.js";
import { connectMemory } from "../../src/transports/memory.js";
import { schemas } from "../../src/validation/v16.js";

const offers = [defineOffer({ version: "1.6", binding: "json", schemas })] as const;
const connection = connectMemory(createStation({ offers }), createCsms({ offers }), {
  identity: "CP-001",
});
if (!connection.ok) throw new Error(connection.error.kind);
const { station, csms } = connection.value;

// What a simulated station does of an invalid request.
let mode: "handle" | "refuse" = "handle";
const reset = () => ({ status: "Accepted" }) as const;
onCall(station, "Reset", reset);
onInvalidCall(station, (request, { action }) => {
  // Left to the session, which refuses it as it does without this handler.
  if (mode === "refuse" || action !== "Reset") return undefined;
  return reset();
});

const sendInvalid = () => submitUnchecked(csms, "Reset", { type: "Sideways" });

const handled = sendInvalid();
// PropertyConstraintViolation /type
console.log(handled.failure?.code, handled.failure?.diagnostics[0]?.instancePath);
// {"ok":true,"value":{"status":"Accepted"}}
console.log(JSON.stringify(await handled.outcome));

mode = "refuse";
const refused = await sendInvalid().outcome;
// PropertyConstraintViolation
console.log(!refused.ok && refused.error.kind === "remote" && refused.error.code);
