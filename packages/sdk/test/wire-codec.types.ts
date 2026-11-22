import { decodeFrame, rpcErrorCodes } from "../src/index.js";
import type {
  CallErrorFrame,
  CallFrame,
  CallResultErrorFrame,
  CallResultFrame,
  DecodeResult,
  DueResponse,
  FrameDiagnostic,
  FrameFor,
  OcppFrame,
  RpcErrorCode,
  SendFrame,
  SignedCallFrame,
} from "../src/index.js";

declare const raw: string;

const call: CallFrame = [2, "1", "Heartbeat", null];
const callResult: CallResultFrame = [3, "1", { status: "Accepted" }];
const callError: CallErrorFrame = [4, "1", "GenericError", "", {}];
const callResultError: CallResultErrorFrame = [5, "1", "ProtocolError", "", {}];
const sendFrame: SendFrame = [6, "1", "NotifyPeriodicEventStream", null];

const signedCall: SignedCallFrame = [2, "1", {}, "BootNotification-Signed", { payload: "eyJ9" }];

const legacyFrames: FrameFor<"1.6">[] = [call, callResult, callError];
const modernFrames: FrameFor<"2.0.1">[] = [call, signedCall, callResult, callError];
const latestFrames: FrameFor<"2.1">[] = [
  call,
  signedCall,
  callResult,
  callError,
  callResultError,
  sendFrame,
];
const anyFrames: OcppFrame[] = [...latestFrames];

// @ts-expect-error Signed messages do not exist on OCPP 1.6 (P4 §7.1 is 2.x only).
const legacySigned: FrameFor<"1.6"> = signedCall;
// @ts-expect-error A signed action ends with "-Signed" (P4 §7.1).
const unsignedAction: SignedCallFrame = [2, "1", {}, "BootNotification", {}];
// @ts-expect-error The extension is an object, never null.
const nullExtension: SignedCallFrame = [2, "1", null, "Heartbeat-Signed", {}];
// @ts-expect-error The signed payload is an object, never null.
const nullSignedPayload: SignedCallFrame = [2, "1", {}, "Heartbeat-Signed", null];

// @ts-expect-error CALLRESULTERROR does not exist on OCPP 1.6.
const legacyResultError: FrameFor<"1.6"> = callResultError;
// @ts-expect-error SEND does not exist on OCPP 2.0.1.
const modernSend: FrameFor<"2.0.1"> = sendFrame;
// @ts-expect-error Error details are an object, never null.
const nullDetails: CallErrorFrame = [4, "1", "GenericError", "", null];
// @ts-expect-error Frames are immutable.
call[1] = "2";

const legacyCode: RpcErrorCode<"1.6"> = "FormationViolation";
const modernCode: RpcErrorCode<"2.0.1"> = "RpcFrameworkError";
const codeFromTable: RpcErrorCode<"2.1"> = rpcErrorCodes["2.1"][0];
// @ts-expect-error OCPP 1.6 spells it FormationViolation (J16E §5.2).
const wrongLegacyCode: RpcErrorCode<"1.6"> = "FormatViolation";
// @ts-expect-error RpcFrameworkError arrives with OCPP 2.0.1.
const missingLegacyCode: RpcErrorCode<"1.6"> = "RpcFrameworkError";
// @ts-expect-error OCPP 2.x spells it OccurrenceConstraintViolation.
const wrongModernCode: RpcErrorCode<"2.0.1"> = "OccurenceConstraintViolation";
// @ts-expect-error The code tables are read-only.
rpcErrorCodes["1.6"] = rpcErrorCodes["2.1"];

const ignore: DueResponse<"1.6"> = { kind: "ignore" };
const legacyAnswer: DueResponse<"1.6"> = {
  kind: "call-error",
  messageId: "1",
  code: "FormationViolation",
};
const latestAnswer: DueResponse<"2.1"> = {
  kind: "call-result-error",
  messageId: "1",
  code: "ProtocolError",
};
// @ts-expect-error CALLRESULTERROR is due on OCPP 2.1 only (P2-21 FR.06).
const legacyResultAnswer: DueResponse<"1.6"> = latestAnswer;
// @ts-expect-error CALLRESULTERROR is due on OCPP 2.1 only (P2-21 FR.06).
const modernResultAnswer: DueResponse<"2.0.1"> = latestAnswer;

const evidence: FrameDiagnostic<"2.0.1"> = {
  reason: "invalid-message-id",
  message: "",
  messageType: 2,
  response: { kind: "call-error", messageId: "-1", code: "RpcFrameworkError" },
};
// @ts-expect-error Absent evidence is omitted, not undefined (exactOptionalPropertyTypes).
const undefinedEvidence: FrameDiagnostic<"1.6"> = {
  reason: "invalid-json",
  message: "",
  messageId: undefined,
  response: ignore,
};
// @ts-expect-error The reason is a closed list.
const unknownReason: FrameDiagnostic<"1.6"> = { reason: "too-big", message: "", response: ignore };

function decodeContract() {
  const legacy: DecodeResult<"1.6"> = decodeFrame(raw, { version: "1.6" });
  if (legacy.ok) {
    const frame: FrameFor<"1.6"> = legacy.frame;
    // @ts-expect-error A 1.6 decode never yields SEND.
    const send: SendFrame = legacy.frame;
    return [frame, send];
  }
  const response: DueResponse<"1.6"> = legacy.diagnostic.response;
  // @ts-expect-error A 1.6 diagnostic never owes CALLRESULTERROR.
  const latest: { kind: "call-result-error" } = legacy.diagnostic.response;

  const modern = decodeFrame(raw, { version: "2.1" });
  const latestFrame: FrameFor<"2.1"> | undefined = modern.ok ? modern.frame : undefined;
  // @ts-expect-error Unknown versions are rejected at compile time.
  decodeFrame(raw, { version: "3.0" });
  // @ts-expect-error The version option is required.
  decodeFrame(raw, {});
  return [response, latest, latestFrame];
}

void [
  legacyFrames,
  modernFrames,
  anyFrames,
  legacySigned,
  unsignedAction,
  nullExtension,
  nullSignedPayload,
  legacyResultError,
  modernSend,
  nullDetails,
  legacyCode,
  modernCode,
  codeFromTable,
  wrongLegacyCode,
  missingLegacyCode,
  wrongModernCode,
  legacyAnswer,
  latestAnswer,
  legacyResultAnswer,
  modernResultAnswer,
  evidence,
  undefinedEvidence,
  unknownReason,
  decodeContract,
];
