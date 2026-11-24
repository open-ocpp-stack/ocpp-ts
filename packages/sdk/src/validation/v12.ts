// Schema set entry point: the OCPP 1.2 JSON schemas only. This project derives
// them from the OCPP 1.2 WSDLs, except for the `connectorId` of
// RemoteStartTransaction, which comes from the 1.2 specification (ADR 0008).
// The pinned OCA archives hold no JSON schema for OCPP 1.2.
import { schemas as generated } from "./generated/v12.js";
import { deepFreeze } from "./schemas.js";
import type { VersionSchemas } from "./schemas.js";

/** The OCPP 1.2 JSON schemas derived by this project, deeply frozen. */
export const schemas: VersionSchemas<"1.2"> = deepFreeze(generated);
