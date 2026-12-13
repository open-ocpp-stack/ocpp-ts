---
"@open-ocpp-stack/ocpp-ts-soap": minor
---

Add `validateSoapPayload`, the OCPP-S validation of a payload: the sequence, occurrences, XSD primitives and facets (`maxLength`, `enumeration`, `fractionDigits`) of the pinned 1.6 WSDLs, where the WSDL decides rather than the OCPP-J JSON schema. A `MeterValues` request without `meterValue` is valid there, an empty required list, an integer outside `xsd:int` or the unit `Celcius` is not. The dialect's fields now carry the facets of their simple types. `/validation/v16` is unchanged.
