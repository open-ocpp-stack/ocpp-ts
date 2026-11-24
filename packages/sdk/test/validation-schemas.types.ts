// Type checks on the ./validation/v12, ./validation/v15, ./validation/v16,
// ./validation/v201 and ./validation/v21 schema sets.
import type { JsonSchemaDocument, VersionSchemas } from "../src/validation/schemas.js";
import type { SpecificationDivergence } from "../src/validation/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";

export const version12: "1.2" = v12.version;
export const version15: "1.5" = v15.version;
export const version16: "1.6" = v16.version;
export const version201: "2.0.1" = v201.version;
export const version21: "2.1" = v21.version;
// @ts-expect-error the 1.6 set is not the 2.1 set
export const wrongVersion: "2.1" = v16.version;
// @ts-expect-error a version set does not stand in for another version
export const wrongSet: VersionSchemas<"2.1"> = v16;

// @ts-expect-error the 1.5 set is not the 1.2 set
export const wrongSet12: VersionSchemas<"1.2"> = v15;
// @ts-expect-error the 1.6 set is not the 1.5 set
export const wrongSet15: VersionSchemas<"1.5"> = v16;

export const authorize12: JsonSchemaDocument = v12.request.Authorize;
export const reserveNow15: JsonSchemaDocument = v15.response.ReserveNow;
// @ts-expect-error ReserveNow arrives with OCPP 1.5
export const reserveNow12: JsonSchemaDocument = v12.request.ReserveNow;
// @ts-expect-error TriggerMessage arrives with OCPP 1.6
export const triggerMessage15: JsonSchemaDocument = v15.request.TriggerMessage;
// @ts-expect-error OCPP 1.2 has no SEND action
export const send12: JsonSchemaDocument = v12.send.NotifyPeriodicEventStream;
// @ts-expect-error OCPP 1.5 has no SEND action
export const send15: JsonSchemaDocument = v15.send.NotifyPeriodicEventStream;
export const authorize16: JsonSchemaDocument = v16.request.Authorize;
export const stream21: JsonSchemaDocument = v21.send.NotifyPeriodicEventStream;
export const energyTransfer21: JsonSchemaDocument = v21.request.NotifyAllowedEnergyTransfer;
// @ts-expect-error NotifyAllowedEnergyTransfer is a 2.1-only action
export const energyTransfer16: JsonSchemaDocument = v16.request.NotifyAllowedEnergyTransfer;
// @ts-expect-error NotifyPeriodicEventStream is a SEND, not a CALL
export const streamRequest: JsonSchemaDocument = v21.request.NotifyPeriodicEventStream;
// @ts-expect-error OCPP 2.0.1 has no SEND action
export const send201: JsonSchemaDocument = v201.send.NotifyPeriodicEventStream;

// @ts-expect-error the schema sets are read-only
v16.request.Authorize = {};
// @ts-expect-error the schema sets are read-only
v12.request.Authorize = {};
// @ts-expect-error the schema sets are read-only
v15.request.Authorize = {};

export const divergences12: readonly SpecificationDivergence[] | undefined = v12.divergences;
// @ts-expect-error a set may carry no divergence
export const divergences16: readonly SpecificationDivergence[] = v16.divergences;
// @ts-expect-error the divergences of a set are read-only
v12.divergences = [];
export const divergence: SpecificationDivergence = {
  id: "1.2-authorize-request-id-tag",
  action: "Authorize",
  kind: "request",
  source: { document: "specification.pdf", section: "6.2" },
  schema: { properties: { idTag: { maxLength: 15 } } },
};
// @ts-expect-error a divergence is read-only
divergence.id = "other";
// @ts-expect-error the source of a divergence is read-only
divergence.source.section = "6.3";
// @ts-expect-error the schema of a divergence is read-only
divergence.schema["type"] = "object";
// @ts-expect-error the divergences of a set are read-only
v12.divergences?.push(divergence);
export const sendDivergence: SpecificationDivergence = {
  ...divergence,
  // @ts-expect-error a divergence applies to a request or a response
  kind: "send",
};
export const versionedDivergence: SpecificationDivergence = {
  ...divergence,
  // @ts-expect-error the set carries the version
  version: "1.2",
};
