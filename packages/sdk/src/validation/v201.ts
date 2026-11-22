// Schema set entry point: the vendored OCPP 2.0.1 JSON schemas only.
import { schemas as generated } from "./generated/v201.js";
import { deepFreeze } from "./schemas.js";
import type { VersionSchemas } from "./schemas.js";

/** The vendored OCPP 2.0.1 JSON schemas, deeply frozen. */
export const schemas: VersionSchemas<"2.0.1"> = deepFreeze(generated);
