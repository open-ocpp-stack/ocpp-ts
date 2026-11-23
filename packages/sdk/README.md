# Open OCPP Stack TypeScript

M0 alpha for Node.js 22.13+ within 22.x, Node.js 24.x and 26.x, and Bun 1.4.5.
The package includes a functional session API, passive OCPP-J inspection and
an in-memory transport.

```ts
import { call, connectMemory, onCall } from "@open-ocpp-stack/ocpp-ts";

const protocol = { version: "1.6", binding: "json" } as const;
const { station, csms } = connectMemory(protocol, protocol);
onCall(csms, "BootNotification", () => ({
  status: "Accepted",
  currentTime: "2026-11-21T00:00:00Z",
  interval: 60,
}));

const result = await call(station, "BootNotification", {
  chargePointVendor: "Example Vendor",
  chargePointModel: "Example Station",
});
if (result.ok) console.log(result.value);
```

Original code is licensed under Apache-2.0. See the bundled
[provenance notice](provenance/NOTICE.md) for the OCA references.
