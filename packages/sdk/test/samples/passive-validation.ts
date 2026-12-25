import { authorizeAction, createValidator } from "../../src/validation/index.js";
import { schemas } from "../../src/validation/v16.js";
import { boundText, createWireInspector, readFrameParts } from "../../src/wire/index.js";
import type { WireObservation } from "../../src/wire/index.js";

const version = "1.6";
const validator = createValidator({ version, schemas });
const maxPending = 100;

/**
 * Checks the frames of one conversation, a station and one CSMS: create one checker per
 * CSMS, mirrors included. Each answers the same CALL under the same id, for itself.
 */
export function createChecker(report: (...problem: string[]) => void) {
  // The action of each CALL of this conversation without a reply yet, by its sender and
  // its id: each peer chooses its own ids.
  const pending = new Map<string, string>();

  return ({ direction, decoded }: WireObservation) => {
    if (decoded === undefined) return;
    if (!decoded.ok) {
      const { messageId = "", action = "", errorCode = "" } = readFrameParts(decoded.value);
      const name = boundText(action || errorCode, 64);
      report(decoded.diagnostic.reason, boundText(messageId, 36), name);
      return;
    }
    const { messageType, messageId = "", action, payload } = readFrameParts(decoded.frame);
    const [sender, receiver] =
      direction === "station-to-csms"
        ? (["station", "csms"] as const)
        : (["csms", "station"] as const);
    const check = (name: string, kind: "request" | "response") => {
      // A null payload stands for an empty one (J16 Table 4).
      const checked = validator.safeParse(name, kind, payload ?? {});
      if (checked.ok) return;
      for (const { code, instancePath, missingProperty } of checked.error.diagnostics) {
        // The name apart: in a JSON Pointer, its `~` and `/` would have to be escaped.
        const missing = missingProperty === undefined ? [] : ["lacks", missingProperty];
        report(boundText(name, 64), kind, code, JSON.stringify(instancePath), ...missing);
      }
    };

    if (messageType === 2 && action !== undefined) {
      const key = `${sender} ${messageId}`;
      pending.delete(key);
      pending.set(key, action);
      // A CALL may never get its reply: the oldest is forgotten.
      if (pending.size > maxPending) pending.delete(pending.keys().next().value!);
      const allowed = authorizeAction({ version, action, frame: "call", sender, receiver });
      if (allowed.ok) check(action, "request");
      else report(allowed.error.reason, boundText(action, 64));
      return;
    }
    // Only a CALLRESULT or a CALLERROR answers a CALL. On 2.1, a SEND answers nothing, and a
    // CALLRESULTERROR answers a CALLRESULT: neither ends a CALL that has the same id.
    if (messageType !== 3 && messageType !== 4) return;
    const key = `${receiver} ${messageId}`;
    const answered = pending.get(key);
    pending.delete(key);
    if (messageType === 3 && answered !== undefined) check(answered, "response");
  };
}

const problems: string[] = [];
const inspectorOf = (conversation: string) =>
  createWireInspector({
    capture: "decoded",
    onObservation: createChecker((...problem) => {
      problems.push([conversation, ...problem].join(" "));
    }),
  });
const primary = inspectorOf("primary");
const mirror = inspectorOf("mirror");
const fromStation = { version, direction: "station-to-csms" } as const;
const fromCsms = { version, direction: "csms-to-station" } as const;

// One CALL, relayed to two CSMSs, which answer it under the same id.
for (const inspector of [primary, mirror]) {
  inspector.observe('[2,"1","Heartbeat",null]', fromStation);
}
primary.observe('[4,"1","InternalError","",{}]', fromCsms);
mirror.observe('[3,"1",{}]', fromCsms);
primary.observe('[2,"2","Reset",{"type":"Soft"}]', fromStation);
primary.observe('[4,"3","GenericError","No details"]', fromCsms);

const [missing, direction, refused] = problems;
// mirror Heartbeat response OccurenceConstraintViolation "" lacks currentTime
console.log(missing);
// primary direction-not-allowed Reset
console.log(direction);
// primary invalid-arity 3 GenericError
console.log(refused);
