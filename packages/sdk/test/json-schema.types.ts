import { createSchemaCompiler } from "../src/json-schema/index.js";
import type { SchemaIssue, SchemaResult, SchemaValidator } from "../src/json-schema/index.js";
import type { Result } from "../src/model/index.js";

declare const local: SchemaResult;
declare const shared: Result<unknown, readonly SchemaIssue[]>;

// The engine's local result type stays interchangeable with the SDK's Result.
const toShared: Result<unknown, readonly SchemaIssue[]> = local;
const toLocal: SchemaResult = shared;

const validator: SchemaValidator = createSchemaCompiler({ defaultDraft: "draft-06" }).compile({});
const result: Result<unknown, readonly SchemaIssue[]> = validator({});

// @ts-expect-error only draft-04 and draft-06 are supported
createSchemaCompiler({ defaultDraft: "draft-07" });

createSchemaCompiler({ defaultDraft: "draft-04", maxDepth: 8, maxIssues: 10 });

// @ts-expect-error resource bounds are numbers
createSchemaCompiler({ maxDepth: "8" });

// @ts-expect-error resource bounds are numbers
createSchemaCompiler({ maxIssues: true });

// @ts-expect-error issues are reported as an error list, not a single issue
const single: Result<unknown, SchemaIssue> = local;

void [toShared, toLocal, result, single];
