// Schema set entry point: the vendored OCPP 1.6 JSON schemas only.
import { schemas as generated } from "./generated/v16.js";
import { deepFreeze } from "./schemas.js";
import type { VersionSchemas } from "./schemas.js";

/** The vendored OCPP 1.6 JSON schemas, deeply frozen. */
export const schemas: VersionSchemas<"1.6"> = deepFreeze(generated);
