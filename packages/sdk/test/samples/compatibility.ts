import {
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
} from "../../src/index.js";
import { defineCompatibilityProfile } from "../../src/compatibility/index.js";
import { createMemoryLink } from "../../src/transports/memory.js";
import { schemas } from "../../src/validation/v16.js";

const profile = defineCompatibilityProfile({
  id: "example-station",
  appliesTo: { versions: ["1.6"] },
  rules: [
    {
      id: "null-iccid",
      action: "BootNotification",
      direction: "incoming-request",
      path: "/iccid",
      behavior: "remove-null-optional-property",
      reason: "The vendor documents it: without a SIM card, iccid is null",
    },
  ],
});

const link = createMemoryLink();
const connection = connectMemory(
  createStation({ offers: [defineOffer({ version: "1.6", binding: "json", schemas })] }),
  createCsms({
    offers: [
      defineOffer({
        version: "1.6",
        binding: "json",
        schemas,
        compatibility: { mode: "apply", profiles: [profile] },
      }),
    ],
  }),
  { link },
);
if (!connection.ok) throw new Error(connection.error.kind);
const { csms } = connection.value;

onEvent(csms, "compatibility", ({ mode, verdict, failure, rules }) => {
  // apply accepted TypeConstraintViolation
  console.log(mode, verdict, failure?.code);
  for (const { profile: name, rule, status } of rules) {
    // example-station null-iccid applied
    console.log(name, rule, status);
  }
});
onCall(csms, "BootNotification", (request) => {
  // {"chargePointVendor":"Example","chargePointModel":"One"}
  console.log(JSON.stringify(request));
  return { status: "Accepted", currentTime: new Date().toISOString(), interval: 300 };
});
const answered = new Promise<void>((resolve) => {
  onEvent(csms, "frame", ({ direction }) => {
    if (direction === "outgoing") resolve();
  });
});

// A session refuses to send it, so it is written on the link as a station would.
await link.station.write(
  '[2,"1","BootNotification",{"chargePointVendor":"Example","chargePointModel":"One","iccid":null}]',
);
await answered;
