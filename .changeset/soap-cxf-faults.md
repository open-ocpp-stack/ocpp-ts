---
"@open-ocpp-stack/ocpp-ts-soap": minor
---

**Breaking for types:** a `SoapService` has a `portType`, its WSDL port type. With `soap: { cxfFaults: true }`, `createSoapStation` and `createSoapCsms` read the Faults of an Apache CXF peer such as SteVe, refused by default: a Fault correlated to a CALL and addressed with CXF's default fault action for that operation with SteVe's fault name `SoapFault` (`cxfFaultAction`) ends it as `remote`, `Sender` on HTTP 500 included, with `details.deviations` naming what was tolerated. `decodeSoap` takes `faultActions`.
