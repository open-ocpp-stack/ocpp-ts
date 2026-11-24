// Type checks: validation error codes come from the wire RPC error code table.
import { authorizationCodes, categoryCodes } from "../src/validation/codes.js";
import type {
  AuthorizationCodeTable,
  AuthorizationErrorCode,
  CategoryCodeTable,
  ValidationErrorCode,
} from "../src/validation/codes.js";
import type { RpcErrorCode } from "../src/wire/frames.js";

type Expect<T extends true> = T;
type Extends<A, B> = [A] extends [B] ? true : false;

export type EveryVersionUsesRpcCodes = [
  Expect<Extends<ValidationErrorCode<"1.2">, RpcErrorCode<"1.2">>>,
  Expect<Extends<ValidationErrorCode<"1.5">, RpcErrorCode<"1.5">>>,
  Expect<Extends<ValidationErrorCode<"1.6">, RpcErrorCode<"1.6">>>,
  Expect<Extends<ValidationErrorCode<"2.0.1">, RpcErrorCode<"2.0.1">>>,
  Expect<Extends<ValidationErrorCode<"2.1">, RpcErrorCode<"2.1">>>,
  Expect<Extends<AuthorizationErrorCode<"1.2">, RpcErrorCode<"1.2">>>,
  Expect<Extends<AuthorizationErrorCode<"1.5">, RpcErrorCode<"1.5">>>,
  Expect<Extends<AuthorizationErrorCode<"1.6">, RpcErrorCode<"1.6">>>,
  Expect<Extends<AuthorizationErrorCode<"2.0.1">, RpcErrorCode<"2.0.1">>>,
  Expect<Extends<AuthorizationErrorCode<"2.1">, RpcErrorCode<"2.1">>>,
];

categoryCodes satisfies CategoryCodeTable;
authorizationCodes satisfies AuthorizationCodeTable;

({
  "1.2": {
    ...categoryCodes["1.2"],
    // @ts-expect-error the 2.x spelling is not a 1.2 RPC error code (J16E §5.2)
    occurrence: "OccurrenceConstraintViolation",
  },
  "1.5": {
    ...categoryCodes["1.5"],
    // @ts-expect-error the 2.x spelling is not a 1.5 RPC error code (J16E §5.2)
    structure: "FormatViolation",
  },
  "1.6": {
    ...categoryCodes["1.6"],
    // @ts-expect-error the 2.x spelling is not a 1.6 RPC error code (J16E §5.2)
    occurrence: "OccurrenceConstraintViolation",
  },
  "2.0.1": categoryCodes["2.0.1"],
  "2.1": categoryCodes["2.1"],
}) satisfies CategoryCodeTable;

({
  "1.2": authorizationCodes["1.2"],
  "1.5": authorizationCodes["1.5"],
  "1.6": authorizationCodes["1.6"],
  "2.0.1": {
    ...authorizationCodes["2.0.1"],
    // @ts-expect-error FormationViolation is the 1.6 code, 2.x has no such code
    "wrong-frame": "FormationViolation",
  },
  "2.1": authorizationCodes["2.1"],
}) satisfies AuthorizationCodeTable;
