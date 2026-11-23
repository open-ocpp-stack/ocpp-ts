# Derived OCPP 1.2 and 1.5 JSON schemas

The files under `v12/` and `v15/` are JSON schemas this project derives from the
pinned OCPP 1.2 and 1.5 WSDLs. They are not Open Charge Alliance schemas: the
pinned archives of these versions contain no JSON schema. The project claims no
OCA conformance and no interoperability for them.

[manifest.json](manifest.json) records the SHA-256 of every file, its source
archive and the WSDLs it is derived from. `scripts/derive-legacy-schemas.py`
regenerates them from the verified archives.

The schemas copy from the WSDLs the names of actions, properties and
attributes, enumeration literals, types, cardinality and lengths. They copy
neither the files nor their comments or documentation text.

## OCPP 1.2

The 36 schemas under `v12/` derive from `CentralSystemService.wsdl.wsdl` and
`ChargePointService.wsdl.wsdl` of the
[OCPP 1.2 archive](https://openchargealliance.org/download/8f974cb33e065b2ac8f7b3a5cab9d09ee2e5977be2f0cef9ebeb3a44e13311fb).
Both files carry the notice "Copyright Logica 2010", followed by "All rights
reserved. This document is protected by international copyright law and may not
be reprinted, reproduced, copied or utilised in whole or in part by any means
including electronic, mechanical, or other means without the prior written
consent of Logica."

One schema adds a property that the WSDL omits: `v12/RemoteStartTransaction.json`
has the optional integer `connectorId` of section 6.22 of the OCPP 1.2
specification, which carries the e-laad.nl notice quoted in the
[attribution of the OCPP sources](../provenance/NOTICE.md). Its manifest entry
names the exception, `1.2-remote-start-transaction-connector-id`.

## OCPP 1.5

The 48 schemas under `v15/` derive from
`OCPP_CentralSystemService_1.5_FINAL.wsdl.wsdl` and
`OCPP_ChargePointService_1.5_FINAL.wsdl.wsdl` of the
[OCPP 1.5 archive](https://openchargealliance.org/download/5082cb08bfcb786d7e2e14d38d94ca96b56469db10b87667cd3cbfcfbc5d14f4).
Both files carry the notice "Copyright e-laad.nl. Free to use without
modifications."

## Specification limits

The lengths and lower bounds that only the specifications state are not in these
schemas. The generated validation modules of the package carry named rules for
them, except for the lower bound of the 1.2 RemoteStartTransaction `connectorId`.
The [attribution of the OCPP sources](../provenance/NOTICE.md) describes these
rules and their status.

## Redistribution

The Apache-2.0 license of the SDK covers the original SDK code and does not
relicense upstream material. The project has not cleared the redistribution of
these schemas under the notices above. The review and the residual risk are
recorded in `docs/decisions/0008-derived-json-binding-for-ocpp-12-and-15.md` of
the repository.
