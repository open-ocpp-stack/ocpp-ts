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
export { boundText, isRpcErrorCode, rpcErrorCodes } from "./frames.js";
export { decodeFrame } from "./decode.js";
export { encodeFrame } from "./encode.js";
export type { FrameParts } from "./parts.js";
export { readFrameParts } from "./parts.js";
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
export type { Subprotocol } from "./subprotocol.js";
export { subprotocolOf, versionOfSubprotocol } from "./subprotocol.js";
