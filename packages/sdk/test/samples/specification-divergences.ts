import { createValidator } from "../../src/validation/index.js";
import { schemas } from "../../src/validation/v15.js";

// One character more than the specification allows; the WSDL states no length.
const payload = { vendorId: "v".repeat(256) };

const warning = createValidator({ version: "1.5", schemas });
const accepted = warning.safeParse("DataTransfer", "request", payload);
if (accepted.ok) {
  for (const { rule, instancePath, source } of accepted.warnings ?? []) {
    // 1.5-data-transfer-request-vendor-id /vendorId 6.13
    console.log(rule, instancePath, source.section);
  }
}

const blocking = createValidator({
  version: "1.5",
  schemas,
  specificationDivergences: "block",
});
const refused = blocking.safeParse("DataTransfer", "request", payload);
if (!refused.ok) {
  for (const { code, instancePath, rule } of refused.error.diagnostics) {
    // PropertyConstraintViolation /vendorId 1.5-data-transfer-request-vendor-id
    console.log(code, instancePath, rule ?? "not a divergence");
  }
}
