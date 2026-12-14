---
"@open-ocpp-stack/ocpp-ts-soap": minor
---

`xsd:anyURI` and `fractionDigits` are checked exactly. `decodeSoap` decides `fractionDigits` on the text, before the number can round digits away, and the encoder refuses a decimal past it. **Breaking for types:** `xsd:anyURI` is a primitive of its own (`SoapPrimitive` gains `"anyURI"`), and it is: collapsed when read, and checked against its XSD 1.0 lexical space (an RFC 2396 reference as RFC 2732 amends it, after the XLink escaping) when read, written and validated.
