# @open-ocpp-stack/ocpp-ts-soap

OCPP-S for [`@open-ocpp-stack/ocpp-ts`](../sdk/README.md): SOAP 1.2 envelopes,
WS-Addressing headers and SOAP Faults for the OCPP 1.2, 1.5 and 1.6 SOAP services,
with the operation tables generated from the pinned WSDLs (`/v12`, `/v15`, `/v16`).
Its sessions serve one version per endpoint. It needs TypeScript 5.7 or later, as the
SDK does ([details](../../docs/package-boundaries.md#supported-typescript-versions)).

This package is installed on purpose: it depends on `fast-xml-parser`, and the
JSON packages never import it ([ADR 0017](../../docs/decisions/0017-optional-soap-package-and-xml-policy.md)).
It has no HTTP transport yet: see [SOAP codec](../../docs/soap.md).

```ts
import { decodeSoap, encodeSoapRequest } from "@open-ocpp-stack/ocpp-ts-soap";
import { dialect } from "@open-ocpp-stack/ocpp-ts-soap/v16";

const request = encodeSoapRequest(dialect, {
  sender: "station",
  action: "Heartbeat",
  chargeBoxIdentity: "CP1",
  payload: {},
  addressing: { messageId: "urn:uuid:1", to: "https://csms.example/ocpp" },
});
if (request.ok) {
  const read = decodeSoap(dialect, request.value, { role: "csms" });
}
```
