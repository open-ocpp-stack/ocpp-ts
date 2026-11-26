import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
} from "../../src/index.js";
import type { CallFailure, Result } from "../../src/index.js";
import { createVirtualTime } from "../../src/testing/index.js";
import { schemas } from "../../src/validation/v16.js";

const offer = defineOffer({ version: "1.6", binding: "json", schemas });
const { clock } = createVirtualTime({ start: new Date("2026-01-01T00:00:00Z") });
const connection = connectMemory(
  createStation({ offers: [offer] }),
  createCsms({ offers: [offer], clock }),
);
if (!connection.ok) throw new Error(connection.error.kind);
const { station, csms } = connection.value;

function outcome(result: Result<unknown, CallFailure>): string {
  if (result.ok) return "ok";
  const { error } = result;
  switch (error.kind) {
    case "remote":
      return `remote ${error.code}`;
    case "invalid-payload":
      return `invalid-payload ${error.failure.code}`;
    case "canceled":
    case "closed":
    case "deadline":
    case "invalid-response":
    case "outcome-unknown":
    case "queue-full":
    case "transport":
    case "unsupported-action":
      return error.kind;
  }
}

onEvent(csms, "handler-error", ({ sequence, at, action }) => {
  // 2 2026-01-01T00:00:00.000Z Authorize
  console.log(sequence, at, action);
});
const removeHandler = onCall(csms, "Authorize", ({ idTag }) => {
  if (idTag === "BROKEN") throw new Error("The token database is down");
  return { idTagInfo: { status: "Accepted" } };
});

const failed = await call(station, "Authorize", { idTag: "BROKEN" });
// remote InternalError
console.log(outcome(failed));

const accepted = await call(station, "Authorize", { idTag: "TAG-1" });
// ok
console.log(outcome(accepted));

const invalid = await call(station, "Authorize", { idTag: "x".repeat(21) });
// invalid-payload PropertyConstraintViolation
console.log(outcome(invalid));

removeHandler();
const unhandled = await call(station, "Authorize", { idTag: "TAG-1" });
// remote NotSupported
console.log(outcome(unhandled));
