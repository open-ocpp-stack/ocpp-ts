import { boundText, decodeFrame, readFrameParts } from "../src/index.js";
import type { FrameParts } from "../src/index.js";

const result = decodeFrame("[]", { version: "1.6" });
const parts: FrameParts = readFrameParts(result.ok ? result.frame : result.value);

const messageType: number | undefined = parts.messageType;
const messageId: string | undefined = parts.messageId;
const bounded: string = boundText(parts.errorDescription ?? "", 255);

// @ts-expect-error a part may be missing
const missing: string = parts.action;
// @ts-expect-error nothing checked the payload
const payload: Readonly<Record<string, unknown>> = parts.payload;
// @ts-expect-error parts are readonly
parts.messageId = "a1";

void [messageType, messageId, bounded, missing, payload];
