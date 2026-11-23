// Schema set entry point: the OCPP 1.5 JSON schemas only. This project derives
// them from the OCPP 1.5 WSDLs (ADR 0008). The pinned OCA archives hold no JSON
// schema for OCPP 1.5.
import { schemas as generated } from "./generated/v15.js";
import { deepFreeze } from "./schemas.js";
import type { VersionSchemas } from "./schemas.js";

/** The OCPP 1.5 JSON schemas derived by this project, deeply frozen. */
export const schemas: VersionSchemas<"1.5"> = deepFreeze(generated);
