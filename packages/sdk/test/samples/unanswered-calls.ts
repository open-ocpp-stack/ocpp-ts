import { createCsms, defineOffer, onEvent } from "../../src/index.js";
import { schemas } from "../../src/validation/v16.js";

const csms = createCsms({ offers: [defineOffer({ version: "1.6", binding: "json", schemas })] });
const timeouts = new Map<string, number>();
onEvent(csms, "unanswered-call", ({ action, reason }) => {
  if (reason.endsWith("-deadline")) timeouts.set(action, (timeouts.get(action) ?? 0) + 1);
});
