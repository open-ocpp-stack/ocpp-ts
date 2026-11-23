// Schema set entry point: the OCPP 1.5 JSON schemas this project derives from
// the OCPP 1.5 WSDLs only. The Open Charge Alliance publishes no such schemas.
import { schemas as generated } from "./generated/v15.js";
import { deepFreeze } from "./schemas.js";
import type { VersionSchemas } from "./schemas.js";

/** The OCPP 1.5 JSON schemas derived from its WSDLs, deeply frozen. */
export const schemas: VersionSchemas<"1.5"> = deepFreeze(generated);
