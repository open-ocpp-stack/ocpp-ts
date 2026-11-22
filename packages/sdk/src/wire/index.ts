export type Payload = Readonly<Record<string, unknown>>;

export type {
  CallErrorFrame,
  CallFrame,
  CallResultErrorFrame,
  CallResultFrame,
  DecodeResult,
  DiagnosticReason,
  DueResponse,
  EncodableFrame,
  EncodeReason,
  EncodeResult,
  FrameDiagnostic,
  FrameFor,
  OcppFrame,
  RpcErrorCode,
  SendFrame,
  SignedCallFrame,
} from "./frames.js";
export { isRpcErrorCode, rpcErrorCodes } from "./frames.js";
export { decodeFrame } from "./decode.js";
export { encodeFrame } from "./encode.js";
export type {
  WireCapture,
  WireContext,
  WireDirection,
  WireEncoding,
  WireInspector,
  WireInspectorOptions,
  WireObservation,
  WireObservationMetadata,
} from "./inspect.js";
export { createWireInspector } from "./inspect.js";

export type Frame =
  | readonly [type: 2, messageId: string, action: string, payload: Payload]
  | readonly [type: 6, messageId: string, action: string, payload: Payload]
  | readonly [type: 3, messageId: string, payload: Payload]
  | readonly [type: 4, messageId: string, code: string, description: string, details: Payload]
  | readonly [type: 5, messageId: string, code: string, description: string, details: Payload];

export type WireInspection =
  | { readonly ok: true; readonly raw: string; readonly frame: Frame }
  | {
      readonly ok: false;
      readonly raw: string;
      readonly issue: "invalid-json" | "invalid-envelope";
    };

function isPayload(value: unknown): value is Payload {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isFrame(value: unknown): value is Frame {
  if (!Array.isArray(value) || typeof value[1] !== "string") return false;
  switch (value[0]) {
    case 2:
    case 6:
      return value.length === 4 && typeof value[2] === "string" && isPayload(value[3]);
    case 3:
      return value.length === 3 && isPayload(value[2]);
    case 4:
    case 5:
      return (
        value.length === 5 &&
        typeof value[2] === "string" &&
        typeof value[3] === "string" &&
        isPayload(value[4])
      );
    default:
      return false;
  }
}

export function inspectWire(raw: string): WireInspection {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, raw, issue: "invalid-json" };
  }
  return isFrame(value)
    ? { ok: true, raw, frame: value }
    : { ok: false, raw, issue: "invalid-envelope" };
}
