// Schema set entry point: the vendored OCPP 2.0.1 JSON schemas only.
import { deepFreeze } from "../model/deep-freeze.js";
import { schemas as generated } from "./generated/v201.js";
import type { VersionSchemas } from "./schemas.js";

/** The vendored OCPP 2.0.1 JSON schemas, deeply frozen. */
export const schemas: VersionSchemas<"2.0.1"> = deepFreeze(generated);
