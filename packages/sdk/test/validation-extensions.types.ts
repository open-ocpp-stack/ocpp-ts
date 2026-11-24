// Type checks on the extension registries of the ./validation entry point.
import type { RequestOf, Version } from "../src/model/index.js";
import {
  authorizeAction,
  createValidator,
  defineAction,
  defineCustomData,
  defineDataTransfer,
} from "../src/validation/index.js";
import type {
  ActionDescriptor,
  AuthorizationOptions,
  CustomDataDescriptor,
  DataTransferDescriptor,
  ValidationExtensions,
  Validator,
  VersionSchemas,
} from "../src/validation/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type ValueOf<R> = R extends { readonly ok: true; readonly value: infer T } ? T : never;

interface PlusRequest {
  readonly seq: number;
}
interface PlusResponse {
  readonly ack: boolean;
}
const schema = { $schema: "http://json-schema.org/draft-06/schema#" };
const routes = [{ sender: "station", receiver: "csms" }] as const;

const plus = defineAction<"HeartbeatPlus", PlusRequest, PlusResponse>({
  action: "HeartbeatPlus",
  request: schema,
  response: schema,
  routes,
});
const acme = defineCustomData<{ readonly level: number }>({ vendorId: "acme", schema });
const transfer = defineDataTransfer({ vendorId: "acme", messageId: "Level", request: schema });

const validator = createValidator({
  version: "2.0.1",
  schemas: v201,
  extensions: { actions: [plus], dataTransfer: [transfer], customData: [acme] },
});
export const typed: Validator<"2.0.1", typeof plus> = validator;
export const descriptor: ActionDescriptor = plus;

const request = validator.safeParse("HeartbeatPlus", "request", {});
export type PlusReq = Expect<Equal<ValueOf<typeof request>, PlusRequest>>;
export const response: PlusResponse = validator.parse("HeartbeatPlus", "response", {});
const unknownAction = validator.safeParse("HeartbeatMinus", "request", {});
export type Unregistered = Expect<Equal<ValueOf<typeof unknownAction>, unknown>>;
const authorize = validator.safeParse("Authorize", "request", {});
export type Catalog = Expect<Equal<ValueOf<typeof authorize>, RequestOf<"2.0.1", "Authorize">>>;
export const keyed = validator.validate(
  "DataTransfer",
  "response",
  {},
  {
    dataTransfer: { vendorId: "acme", messageId: "Level" },
  },
);

// A name of another version's catalog only is an extension action here.
export const diagnostics = createValidator({
  version: "2.0.1",
  schemas: v201,
  extensions: {
    actions: [
      defineAction({
        action: "DiagnosticsStatusNotification",
        request: schema,
        response: schema,
        routes,
      }),
    ],
  },
});
export const authorized = authorizeAction(
  { version: "2.0.1", action: "HeartbeatPlus", frame: "call", sender: "station", receiver: "csms" },
  { extensions: { actions: [plus] } },
);

const authorizeAction201 = defineAction({
  action: "Authorize",
  request: schema,
  response: schema,
  routes,
});
export const catalogName = createValidator({
  version: "2.0.1",
  schemas: v201,
  // @ts-expect-error an action of the version's catalog is not an extension
  extensions: { actions: [authorizeAction201] },
});
export const customData16 = createValidator({
  version: "1.6",
  schemas: v16,
  // @ts-expect-error OCPP 1.6 has no CustomData
  extensions: { customData: [acme] },
});
export const customData12 = createValidator({
  version: "1.2",
  schemas: v12,
  // @ts-expect-error OCPP 1.2 has no CustomData
  extensions: { customData: [acme] },
});
export const customData15 = createValidator({
  version: "1.5",
  schemas: v15,
  // @ts-expect-error OCPP 1.5 has no CustomData
  extensions: { customData: [acme] },
});
export const transfer15 = createValidator({
  version: "1.5",
  schemas: v15,
  extensions: { actions: [plus], dataTransfer: [transfer] },
});
// DataTransfer is a free action name on 1.2, and the payload type follows it.
const transferAction = defineAction<"DataTransfer", PlusRequest, PlusResponse>({
  action: "DataTransfer",
  request: schema,
  response: schema,
  routes,
});
const transferAction12 = createValidator({
  version: "1.2",
  schemas: v12,
  extensions: { actions: [transferAction] },
});
export const transferRequest12: PlusRequest = transferAction12.parse("DataTransfer", "request", {});
export const transferAction15 = createValidator({
  version: "1.5",
  schemas: v15,
  // @ts-expect-error DataTransfer is an OCPP 1.5 action
  extensions: { actions: [transferAction] },
});

type Registry<V extends Version, K extends "customData" | "dataTransfer"> = Exclude<
  ValidationExtensions<V>[K],
  undefined
>;
type Transfers = readonly DataTransferDescriptor[];
type Customs = readonly CustomDataDescriptor[];
export type Transfer15 = Expect<Equal<Registry<"1.5", "dataTransfer">, Transfers>>;
export type Transfer16 = Expect<Equal<Registry<"1.6", "dataTransfer">, Transfers>>;
export type Transfer2x = Expect<Equal<Registry<"2.0.1" | "2.1", "dataTransfer">, Transfers>>;
export type Custom1x = Expect<Equal<Registry<"1.2" | "1.5" | "1.6", "customData">, never>>;
export type Custom201 = Expect<Equal<Registry<"2.0.1", "customData">, Customs>>;
export type Custom21 = Expect<Equal<Registry<"2.1", "customData">, Customs>>;
// Without a known version, every registry some version has is accepted.
export type AnyTransfer = Expect<Equal<Registry<Version, "dataTransfer">, Transfers>>;
export type AnyCustom = Expect<Equal<Registry<Version, "customData">, Customs>>;

// A generic version takes the registry: the refusal on 1.2 is a TypeError at creation.
export const genericTransfer = <V extends "1.6" | "2.0.1" | "2.1">(
  version: V,
  schemas: VersionSchemas<V>,
) => createValidator({ version, schemas, extensions: { dataTransfer: [transfer] } });
export const genericExtensions = <V extends "2.0.1" | "2.1">(
  dataTransfer: Transfers,
): ValidationExtensions<V> => ({ dataTransfer });
export const anyTransfer = <V extends Version>(version: V, schemas: VersionSchemas<V>) =>
  createValidator({
    version,
    schemas,
    extensions: { dataTransfer: [transfer] },
  });
export const anyExtensions = <V extends Version>(
  dataTransfer: Transfers,
): ValidationExtensions<V> => ({ dataTransfer });

// The registries and options of a version are some version's.
export const widened201 = (extensions: ValidationExtensions<"2.0.1">): ValidationExtensions =>
  extensions;
export const widened = <V extends Version>(
  extensions: ValidationExtensions<V>,
): ValidationExtensions => extensions;
export const widenedOptions16 = (options: AuthorizationOptions<"1.6">): AuthorizationOptions =>
  options;

// Those of no known version, or of several, go to the validator of one of them.
export const default16 = (extensions: ValidationExtensions) =>
  createValidator({ version: "1.6", schemas: v16, extensions });
export const default21 = (extensions: ValidationExtensions) =>
  createValidator({ version: "2.1", schemas: v21, extensions });
export const union21 = (extensions: ValidationExtensions<"2.0.1" | "2.1">) =>
  createValidator({ version: "2.1", schemas: v21, extensions });

// authorizeAction takes the registries its version's validator takes.
const boot = {
  action: "BootNotification",
  frame: "call",
  sender: "station",
  receiver: "csms",
} as const;
export const defaultOptions16 = (options: AuthorizationOptions) =>
  authorizeAction({ version: "1.6", ...boot }, options);
export const defaultOptions21 = (options: AuthorizationOptions) =>
  authorizeAction({ version: "2.1", ...boot }, options);
export const unionOptions21 = (options: AuthorizationOptions<"2.0.1" | "2.1">) =>
  authorizeAction({ version: "2.1", ...boot }, options);
export const defaultExtensions16 = (extensions: ValidationExtensions) =>
  authorizeAction({ version: "1.6", ...boot }, { extensions });
export const defaultExtensions21 = (extensions: ValidationExtensions) =>
  authorizeAction({ version: "2.1", ...boot }, { extensions });
export const unionExtensions21 = (extensions: ValidationExtensions<"2.0.1" | "2.1">) =>
  authorizeAction({ version: "2.1", ...boot }, { extensions });
authorizeAction(
  { version: "1.5", ...boot },
  { extensions: { actions: [plus], dataTransfer: [transfer] } },
);
authorizeAction(
  { version: "2.1", ...boot },
  { extensions: { dataTransfer: [transfer], customData: [acme] } },
);
// @ts-expect-error OCPP 1.2 has no CustomData
authorizeAction({ version: "1.2", ...boot }, { extensions: { customData: [acme] } });
// @ts-expect-error OCPP 1.5 has no CustomData
authorizeAction({ version: "1.5", ...boot }, { extensions: { customData: [acme] } });
// @ts-expect-error OCPP 1.6 has no CustomData
authorizeAction({ version: "1.6", ...boot }, { extensions: { customData: [acme] } });
// @ts-expect-error an action name is a string
export const numericAction = defineAction({ action: 1, request: schema, response: schema, routes });
export const badRole = defineAction({
  action: "X",
  request: schema,
  response: schema,
  // @ts-expect-error a route joins two known roles
  routes: [{ sender: "charger", receiver: "csms" }],
});
export const noRoute = defineAction({
  action: "X",
  request: schema,
  response: schema,
  // @ts-expect-error an action travels along at least one route
  routes: [],
});
// @ts-expect-error a schema is an object
export const stringSchema = defineAction({ action: "X", request: "{}", response: schema, routes });
// @ts-expect-error vendorId is a string
export const numericVendor = defineDataTransfer({ vendorId: 7 });
// @ts-expect-error messageId is a string
export const numericMessage = defineDataTransfer({ vendorId: "acme", messageId: 7 });
export const requiredData = defineDataTransfer({
  vendorId: "acme",
  request: schema,
  required: true,
});
// @ts-expect-error required is a boolean
export const stringRequired = defineDataTransfer({ vendorId: "acme", required: "yes" });
// @ts-expect-error a CustomData registration needs its schema
export const noSchema = defineCustomData({ vendorId: "acme" });
// @ts-expect-error the DataTransfer keys need a vendorId
export const noVendor = validator.validate("DataTransfer", "response", {}, { dataTransfer: {} });

// OCPP 1.2 has no DataTransfer: its type refuses the registry, even an empty one.
export type Transfer12 = Expect<Equal<Registry<"1.2", "dataTransfer">, never>>;
export const transfer12 = createValidator({
  version: "1.2",
  schemas: v12,
  // @ts-expect-error OCPP 1.2 has no DataTransfer
  extensions: { dataTransfer: [transfer] },
});
export const emptyTransfer12 = createValidator({
  version: "1.2",
  schemas: v12,
  // @ts-expect-error OCPP 1.2 has no DataTransfer
  extensions: { dataTransfer: [] },
});
const both = { actions: [plus], dataTransfer: [transfer] };
export const mixedTransfer12 = createValidator({
  version: "1.2",
  schemas: v12,
  // @ts-expect-error OCPP 1.2 has no DataTransfer
  extensions: both,
});
// @ts-expect-error OCPP 1.2 has no DataTransfer
authorizeAction({ version: "1.2", ...boot }, { extensions: { dataTransfer: [transfer] } });

// Registries of no known version, or of several, still go to a 1.2 validator,
// which throws when they hold DataTransfer.
export const typed12 = (extensions: ValidationExtensions<"1.2">) =>
  createValidator({ version: "1.2", schemas: v12, extensions });
export const default12 = (extensions: ValidationExtensions) =>
  createValidator({ version: "1.2", schemas: v12, extensions });
export const union12 = (extensions: ValidationExtensions<"1.2" | "1.6">) =>
  createValidator({ version: "1.2", schemas: v12, extensions });
export const defaultOptions12 = (options: AuthorizationOptions) =>
  authorizeAction({ version: "1.2", ...boot }, options);

// A version that may be 1.2 takes the registry, and so does an untyped one.
export type UnionTransfer = Expect<Equal<Registry<"1.2" | "1.6", "dataTransfer">, Transfers>>;
export type UntypedTransfer = Expect<Equal<Registry<any, "dataTransfer">, Transfers>>;
export const unionTransfer = (
  version: "1.2" | "1.6",
  schemas: VersionSchemas<"1.2" | "1.6">,
): PlusResponse =>
  createValidator({
    version,
    schemas,
    extensions: { actions: [plus], dataTransfer: [transfer] },
  }).parse("HeartbeatPlus", "response", {});
export const generic12 = <V extends "1.2">(version: V, schemas: VersionSchemas<V>) =>
  createValidator({ version, schemas, extensions: { dataTransfer: [transfer] } });
export const anyInline = <V extends Version>(version: V, schemas: VersionSchemas<V>) =>
  createValidator({ version, schemas, extensions: { dataTransfer: [{ vendorId: "acme" }] } });
export const readTransfer = <V extends Version>(
  extensions: ValidationExtensions<V>,
): Transfers | undefined => extensions.dataTransfer;

// The payload types of registered actions follow them next to a DataTransfer registry.
export const plus16: PlusResponse = createValidator({
  version: "1.6",
  schemas: v16,
  extensions: { actions: [plus], dataTransfer: [{ vendorId: "acme" }] },
}).parse("HeartbeatPlus", "response", {});
export const plus201: PlusResponse = createValidator({
  version: "2.0.1",
  schemas: v201,
  extensions: both,
}).parse("HeartbeatPlus", "response", {});
export const plus21: PlusResponse = createValidator({
  version: "2.1",
  schemas: v21,
  extensions: { actions: [plus], dataTransfer: [{ vendorId: "acme" }] },
}).parse("HeartbeatPlus", "response", {});
// @ts-expect-error the response of HeartbeatPlus has no text
export const text16: { readonly text: string } = createValidator({
  version: "1.6",
  schemas: v16,
  extensions: both,
}).parse("HeartbeatPlus", "response", {});

// Unknown properties are refused in a registry literal, with a generic version too.
export const excess12 = createValidator({
  version: "1.2",
  schemas: v12,
  // @ts-expect-error not a registry
  extensions: { actions: [plus], transfers: [] },
});
export const excess16 = createValidator({
  version: "1.6",
  schemas: v16,
  // @ts-expect-error not a registry
  extensions: { dataTransfer: [transfer], transfers: [] },
});
export const excess201 = createValidator({
  version: "2.0.1",
  schemas: v201,
  // @ts-expect-error not a field of a DataTransfer registration
  extensions: { dataTransfer: [{ vendorId: "acme", vendor: "acme" }] },
});
export const excess21 = createValidator({
  version: "2.1",
  schemas: v21,
  // @ts-expect-error not a registry
  extensions: { dataTransfer: [transfer], transfers: [] },
});
export const genericExcess = <V extends Version>(version: V, schemas: VersionSchemas<V>) =>
  createValidator({
    version,
    schemas,
    // @ts-expect-error not a registry
    extensions: { dataTransfer: [transfer], transfers: [] },
  });
export const genericNestedExcess = <V extends Version>(version: V, schemas: VersionSchemas<V>) =>
  createValidator({
    version,
    schemas,
    // @ts-expect-error not a field of a DataTransfer registration
    extensions: { dataTransfer: [{ vendorId: "acme", vendor: "acme" }] },
  });
