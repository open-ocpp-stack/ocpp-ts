import { authorizeAction, createValidator } from "../../src/validation/index.js";
import { schemas } from "../../src/validation/v16.js";
import { boundText, createWireInspector, readFrameParts } from "../../src/wire/index.js";
import type { WireObservation } from "../../src/wire/index.js";

const version = "1.6";
const validator = createValidator({ version, schemas });
const maxPending = 100;

/** Checks the frames of one conversation: a station and one CSMS. */
function createChecker(report: (...problem: string[]) => void) {
  // The action of each CALL without a reply yet, by its sender and its id.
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
        const missing = missingProperty === undefined ? "" : `/${missingProperty}`;
        report(boundText(name, 64), kind, code, `${instancePath}${missing}`);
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
    const key = `${receiver} ${messageId}`;
    const answered = pending.get(key);
    pending.delete(key);
    if (messageType === 3 && answered !== undefined) check(answered, "response");
  };
}

const problems: string[][] = [];
const inspector = createWireInspector({
  capture: "decoded",
  onObservation: createChecker((...problem) => {
    problems.push(problem);
  }),
});
const fromStation = { version, direction: "station-to-csms" } as const;
const fromCsms = { version, direction: "csms-to-station" } as const;

inspector.observe('[2,"1","Heartbeat",null]', fromStation);
inspector.observe('[3,"1",{}]', fromCsms);
inspector.observe('[2,"2","Reset",{"type":"Soft"}]', fromStation);
inspector.observe('[4,"3","GenericError","No details"]', fromCsms);

const [missing = [], direction = [], refused = []] = problems;
// Heartbeat response OccurenceConstraintViolation /currentTime
console.log(...missing);
// direction-not-allowed Reset
console.log(...direction);
// invalid-arity 3 GenericError
console.log(...refused);
