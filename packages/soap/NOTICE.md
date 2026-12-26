# Attribution of the OCPP SOAP sources

The dialects of this package (`/v12`, `/v15` and `/v16`) are generated from the
WSDLs that the [Open Charge Alliance](https://openchargealliance.org/my-oca/ocpp/)
publishes in its archives. They copy from them the names of services, operations,
elements and types, the action URIs, enumeration literals, order, cardinality,
lengths and other facets. They copy neither the files, nor their comments, nor
their documentation text. No WSDL, XSD or specification is in the package. The head
of each generated module names its WSDLs and their SHA-256.

| Version | Notice in both WSDLs                                                                                                                                                                                                                                                                                 |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.2     | "Copyright Logica 2010" and "All rights reserved. This document is protected by international copyright law and may not be reprinted, reproduced, copied or utilised in whole or in part by any means including electronic, mechanical, or other means without the prior written consent of Logica." |
| 1.5     | "Copyright e-laad.nl. Free to use without modifications."                                                                                                                                                                                                                                            |
| 1.6     | Open Charge Alliance, [CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/)                                                                                                                                                                                                                |

The Apache-2.0 license of this package covers its original code and does not
relicense the upstream material. The project has not cleared the redistribution of
the dialects under these notices. The project claims no conformance and no
endorsement by the Open Charge Alliance.

The notice of `@open-ocpp-stack/ocpp-ts`, a peer dependency, covers the payload types
and the schemas, which are not in this package.
