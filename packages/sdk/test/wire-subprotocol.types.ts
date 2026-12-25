import { decodeFrame, subprotocolOf, versionOfSubprotocol } from "../src/wire/index.js";
import type { Subprotocol } from "../src/wire/index.js";
import type { Version } from "../src/model/index.js";

declare const raw: string;
declare const negotiated: string;

const token: "ocpp2.0.1" = subprotocolOf("2.0.1");
const any: Subprotocol = subprotocolOf("1.6" as Version);
// The version of a known token goes to the codec without a cast.
const version = versionOfSubprotocol(negotiated);
const decoded = version && decodeFrame(raw, { version });
const absent: Version | undefined = versionOfSubprotocol(undefined);

// @ts-expect-error a token may name no version
const certain: Version = versionOfSubprotocol(negotiated);
// @ts-expect-error the SDK does not support OCPP 2.0
subprotocolOf("2.0");
// @ts-expect-error a token is not a version
subprotocolOf("ocpp1.6");
// @ts-expect-error ocpp2.0 is no token of the SDK
const unsupported: Subprotocol = "ocpp2.0";

void [absent, any, certain, decoded, token, unsupported];
