# Derived OCPP 1.2 and 1.5 JSON schemas

The files under `v12/` and `v15/` are JSON schemas this project derives from the
pinned OCPP 1.2 and 1.5 WSDLs. They are not Open Charge Alliance schemas: the
Open Charge Alliance publishes no JSON schema for these versions. The project
claims no OCA conformance and no interoperability for them.

[manifest.json](manifest.json) records the SHA-256 of every file, its source
archive and the WSDLs it is derived from. `scripts/derive-legacy-schemas.py`
regenerates them from the verified archives. See the
[attribution of the OCPP sources](../provenance/NOTICE.md) for the notices the
WSDLs carry.
