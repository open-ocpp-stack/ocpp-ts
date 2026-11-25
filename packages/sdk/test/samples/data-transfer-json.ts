import { createValidator, defineDataTransfer } from "../../src/validation/index.js";
import { schemas } from "../../src/validation/v16.js";

const keys = { vendorId: "com.example", messageId: "Level" };
const level = defineDataTransfer({
  ...keys,
  dataEncoding: "json",
  request: {
    $schema: "http://json-schema.org/draft-06/schema#",
    type: "object",
    properties: { level: { type: "integer", maximum: 5 } },
    required: ["level"],
  },
});
const validator = createValidator({
  version: "1.6",
  schemas,
  extensions: { dataTransfer: [level] },
});

const received = { ...keys, data: '{"level": 2}' };
const accepted = validator.safeParse("DataTransfer", "request", received);
if (accepted.ok) {
  // {"level": 2} is decoded as {"level":2}
  console.log(accepted.value.data, "is decoded as", JSON.stringify(accepted.decodedData));
}

const refused = validator.safeParse("DataTransfer", "request", { ...keys, data: "level=2" });
if (!refused.ok) {
  for (const { code, instancePath, keyword } of refused.error.diagnostics) {
    // PropertyConstraintViolation /data dataEncoding
    console.log(code, instancePath, keyword);
  }
}
