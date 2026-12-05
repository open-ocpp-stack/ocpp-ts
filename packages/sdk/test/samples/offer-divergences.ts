import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
} from "../../src/index.js";
import { schemas } from "../../src/validation/v15.js";

const offer = defineOffer({
  version: "1.5",
  binding: "json",
  schemas,
  specificationDivergences: "block",
});
const connection = connectMemory(
  createStation({ offers: [offer] }),
  createCsms({ offers: [offer] }),
);
if (!connection.ok) throw new Error(connection.error.kind);
const { station, csms } = connection.value;
// Never called: the station does not send what a rule refuses.
onCall(csms, "DataTransfer", () => ({ status: "Rejected" }));

// The schema accepts this vendorId, and a divergence rule refuses it.
const result = await call(station, "DataTransfer", { vendorId: "x".repeat(256) });
if (!result.ok && result.error.kind === "invalid-payload") {
  const [diagnostic] = result.error.failure.diagnostics;
  // PropertyConstraintViolation 1.5-data-transfer-request-vendor-id
  console.log(result.error.failure.code, diagnostic && "rule" in diagnostic && diagnostic.rule);
}
