import { decodeFrame, encodeFrame, isRpcErrorCode, rpcErrorCodes } from "../src/index.js";
import type {
  CallErrorFrame,
  CallFrame,
  CallResultErrorFrame,
  CallResultFrame,
  DecodeResult,
  DueResponse,
  EncodableFrame,
  EncodeResult,
  FrameDiagnostic,
  FrameFor,
  OcppFrame,
  RpcErrorCode,
  SendFrame,
  SignedCallFrame,
} from "../src/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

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

// OCPP 1.2 and 1.5 have the frames, codes and due responses of 1.6 (ADR 0008).
export type DerivedRows = [
  Expect<Equal<FrameFor<"1.2">, FrameFor<"1.6">>>,
  Expect<Equal<FrameFor<"1.5">, FrameFor<"1.6">>>,
  Expect<Equal<EncodableFrame<"1.2">, EncodableFrame<"1.6">>>,
  Expect<Equal<EncodableFrame<"1.5">, EncodableFrame<"1.6">>>,
  Expect<Equal<RpcErrorCode<"1.2">, RpcErrorCode<"1.6">>>,
  Expect<Equal<RpcErrorCode<"1.5">, RpcErrorCode<"1.6">>>,
  Expect<Equal<DueResponse<"1.2">, DueResponse<"1.6">>>,
  Expect<Equal<DueResponse<"1.5">, DueResponse<"1.6">>>,
];
const frames12: FrameFor<"1.2">[] = [call, callResult, callError];
const frames15: FrameFor<"1.5">[] = [call, callResult, callError];
const codes12: RpcErrorCode<"1.2">[] = ["FormationViolation", "OccurenceConstraintViolation"];
const codes15: RpcErrorCode<"1.5">[] = ["FormationViolation", "OccurenceConstraintViolation"];

function derivedNegatives() {
  // @ts-expect-error Signed messages do not exist on OCPP 1.2 (P4 §7.1 is 2.x only).
  const signed12: FrameFor<"1.2"> = signedCall;
  // @ts-expect-error Signed messages do not exist on OCPP 1.5 (P4 §7.1 is 2.x only).
  const signed15: FrameFor<"1.5"> = signedCall;
  // @ts-expect-error CALLRESULTERROR does not exist on OCPP 1.2 (J16 §4.1.3).
  const resultError12: FrameFor<"1.2"> = callResultError;
  // @ts-expect-error CALLRESULTERROR does not exist on OCPP 1.5 (J16 §4.1.3).
  const resultError15: FrameFor<"1.5"> = callResultError;
  // @ts-expect-error SEND does not exist on OCPP 1.2 (J16 §4.1.3).
  const send12: FrameFor<"1.2"> = sendFrame;
  // @ts-expect-error SEND does not exist on OCPP 1.5 (J16 §4.1.3).
  const send15: FrameFor<"1.5"> = sendFrame;
  // @ts-expect-error OCPP 1.2 spells it FormationViolation (J16E §5.2).
  const format12: RpcErrorCode<"1.2"> = "FormatViolation";
  // @ts-expect-error OCPP 1.5 spells it FormationViolation (J16E §5.2).
  const format15: RpcErrorCode<"1.5"> = "FormatViolation";
  // @ts-expect-error RpcFrameworkError arrives with OCPP 2.0.1.
  const framework12: RpcErrorCode<"1.2"> = "RpcFrameworkError";
  // @ts-expect-error RpcFrameworkError arrives with OCPP 2.0.1.
  const framework15: RpcErrorCode<"1.5"> = "RpcFrameworkError";
  // @ts-expect-error CALLRESULTERROR is due on OCPP 2.1 only (P2-21 FR.06).
  const due12: DueResponse<"1.2"> = latestAnswer;
  // @ts-expect-error CALLRESULTERROR is due on OCPP 2.1 only (P2-21 FR.06).
  const due15: DueResponse<"1.5"> = latestAnswer;
  return [
    signed12,
    signed15,
    resultError12,
    resultError15,
    send12,
    send15,
    format12,
    format15,
    framework12,
    framework15,
    due12,
    due15,
  ];
}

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

declare const latestFrame: FrameFor<"2.1">;
declare const legacyEncodable: EncodableFrame<"1.6">;

function encodeContract() {
  // Every kind each version defines (J16 §4.2.1-4.2.3, P4-201/P4-21 §4.2, §7.1).
  const results: EncodeResult[] = [
    encodeFrame([2, "1", "Heartbeat", null], { version: "1.6" }),
    encodeFrame([3, "1", {}], { version: "1.6" }),
    encodeFrame([4, "1", "FormationViolation", "", {}], { version: "1.6" }),
    encodeFrame(legacyEncodable, { version: "1.6" }),
    encodeFrame([2, "1", "Heartbeat", null], { version: "1.2" }),
    encodeFrame([3, "1", {}], { version: "1.2" }),
    encodeFrame([4, "1", "FormationViolation", "", {}], { version: "1.2" }),
    encodeFrame(legacyEncodable, { version: "1.2" }),
    encodeFrame([2, "1", "Heartbeat", null], { version: "1.5" }),
    encodeFrame([3, "1", {}], { version: "1.5" }),
    encodeFrame([4, "1", "FormationViolation", "", {}], { version: "1.5" }),
    encodeFrame(legacyEncodable, { version: "1.5" }),
    encodeFrame([2, "1", "Heartbeat", {}], { version: "2.0.1" }),
    encodeFrame([2, "1", {}, "Heartbeat-Signed", {}], { version: "2.0.1" }),
    encodeFrame([3, "1", null], { version: "2.0.1" }),
    encodeFrame([4, "1", "RpcFrameworkError", "", {}], { version: "2.0.1" }),
    encodeFrame([2, "1", "Heartbeat", {}], { version: "2.1" }),
    encodeFrame([2, "1", {}, "Heartbeat-Signed", {}], { version: "2.1" }),
    encodeFrame([3, "1", null], { version: "2.1" }),
    encodeFrame([4, "1", "FormatViolation", "", {}], { version: "2.1" }),
    encodeFrame([5, "1", "ProtocolError", "", {}], { version: "2.1" }),
    encodeFrame([6, "1", "NotifyPeriodicEventStream", null], { version: "2.1" }),
    encodeFrame(latestFrame as EncodableFrame<"2.1">, { version: "2.1" }),
  ];
  const result = encodeFrame([3, "1", {}], { version: "1.6" });
  const raw: string = result.ok ? result.raw : result.message;

  // @ts-expect-error SEND does not exist on OCPP 1.6 (J16 §4.1.3).
  encodeFrame([6, "1", "NotifyPeriodicEventStream", {}], { version: "1.6" });
  // @ts-expect-error SEND does not exist on OCPP 1.2 (J16 §4.1.3).
  encodeFrame([6, "1", "NotifyPeriodicEventStream", {}], { version: "1.2" });
  // @ts-expect-error SEND does not exist on OCPP 1.5 (J16 §4.1.3).
  encodeFrame([6, "1", "NotifyPeriodicEventStream", {}], { version: "1.5" });
  // @ts-expect-error CALLRESULTERROR does not exist on OCPP 1.2 (J16 §4.1.3).
  encodeFrame([5, "1", "ProtocolError", "", {}], { version: "1.2" });
  // @ts-expect-error CALLRESULTERROR does not exist on OCPP 1.5 (J16 §4.1.3).
  encodeFrame([5, "1", "ProtocolError", "", {}], { version: "1.5" });
  // @ts-expect-error Signed messages do not exist on OCPP 1.2 (P4 §7.1 is 2.x only).
  encodeFrame([2, "1", {}, "Heartbeat-Signed", {}], { version: "1.2" });
  // @ts-expect-error Signed messages do not exist on OCPP 1.5 (P4 §7.1 is 2.x only).
  encodeFrame([2, "1", {}, "Heartbeat-Signed", {}], { version: "1.5" });
  // @ts-expect-error RpcFrameworkError arrives with OCPP 2.0.1 (P4-201 §4.3 Table 8).
  encodeFrame([4, "1", "RpcFrameworkError", "", {}], { version: "1.2" });
  // @ts-expect-error OCPP 1.5 spells it FormationViolation (J16E §5.2).
  encodeFrame([4, "1", "FormatViolation", "", {}], { version: "1.5" });
  // @ts-expect-error SEND does not exist on OCPP 2.0.1 (E201 §4.1).
  encodeFrame([6, "1", "NotifyPeriodicEventStream", {}], { version: "2.0.1" });
  // @ts-expect-error CALLRESULTERROR does not exist on OCPP 1.6 (J16 §4.1.3).
  encodeFrame([5, "1", "ProtocolError", "", {}], { version: "1.6" });
  // @ts-expect-error CALLRESULTERROR does not exist on OCPP 2.0.1 (E201 §4.1).
  encodeFrame([5, "1", "ProtocolError", "", {}], { version: "2.0.1" });
  // @ts-expect-error Signed messages do not exist on OCPP 1.6 (P4 §7.1 is 2.x only).
  encodeFrame([2, "1", {}, "Heartbeat-Signed", {}], { version: "1.6" });
  // @ts-expect-error RpcFrameworkError arrives with OCPP 2.0.1 (P4-201 §4.3 Table 8).
  encodeFrame([4, "1", "RpcFrameworkError", "", {}], { version: "1.6" });
  // @ts-expect-error OCPP 2.x spells it FormatViolation (J16E §5.2).
  encodeFrame([4, "1", "FormationViolation", "", {}], { version: "2.0.1" });
  // @ts-expect-error OCPP 2.1 spells it FormatViolation (P4-21 §4.3 Table 9).
  encodeFrame([5, "1", "FormationViolation", "", {}], { version: "2.1" });
  // @ts-expect-error A 2.1 frame may be a SEND, which OCPP 1.6 lacks: the version decides.
  encodeFrame(latestFrame as EncodableFrame<"2.1">, { version: "1.6" });
  // @ts-expect-error A FrameFor<"2.1"> is not a 1.6 frame.
  encodeFrame(latestFrame, { version: "1.6" });
  // @ts-expect-error A decoded 2.1 frame has a string code; narrow it to the table first.
  encodeFrame(latestFrame, { version: "2.1" });
  // @ts-expect-error The version option is required.
  encodeFrame([3, "1", {}], {});
  return [results, raw];
}

declare const decodedError: CallErrorFrame;

function guardContract() {
  const [type, messageId, code, description, details] = decodedError;
  // @ts-expect-error A decoded code is a string until `isRpcErrorCode` narrows it.
  encodeFrame([type, messageId, code, description, details], { version: "2.1" });
  if (isRpcErrorCode("2.1", code)) {
    const narrowed: RpcErrorCode<"2.1"> = code;
    encodeFrame([type, messageId, code, description, details], { version: "2.1" });
    // @ts-expect-error A code narrowed for 2.1 is not a 1.6 code.
    encodeFrame([type, messageId, code, description, details], { version: "1.6" });
    // @ts-expect-error A code narrowed for 2.1 is not a 1.5 code.
    encodeFrame([type, messageId, code, description, details], { version: "1.5" });
    // @ts-expect-error A code narrowed for 2.1 is not a 1.2 code.
    encodeFrame([type, messageId, code, description, details], { version: "1.2" });
    return narrowed;
  }
  if (isRpcErrorCode("1.5", code)) {
    // A code narrowed for 1.5 is a code of every version that follows OCPP-J 1.6.
    encodeFrame([type, messageId, code, description, details], { version: "1.2" });
    encodeFrame([type, messageId, code, description, details], { version: "1.5" });
    // @ts-expect-error A code narrowed for 1.5 is not a 2.1 code.
    encodeFrame([type, messageId, code, description, details], { version: "2.1" });
    return code;
  }
  // @ts-expect-error Unknown versions are rejected at compile time.
  isRpcErrorCode("3.0", code);
  return code;
}

void [
  derivedNegatives,
  frames12,
  frames15,
  codes12,
  codes15,
  encodeContract,
  guardContract,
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
