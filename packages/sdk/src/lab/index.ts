// The Lab (#32): raw OCPP-J over WebSocket, in both roles, and raw HTTP for
// OCPP-S, for tests that must send what a conforming endpoint never would.
// Isolated from `rpc` and from the SOAP codec: nothing here opens a session,
// validates a payload, parses XML or correlates by anything but id.
export { connectLab } from "./connect.js";
export type { ConnectLabOptions, LabConnectFailure } from "./connect.js";
export { readMessage } from "./connection.js";
export type {
  LabCaptureLimits,
  LabCaptureOverflow,
  LabClosed,
  LabConnection,
  LabFrame,
  LabLost,
  LabMessage,
  LabSendFailure,
  LabSilenceFailure,
  LabWaitFailure,
  LabWaitOptions,
} from "./connection.js";
export { listenLab } from "./listen.js";
export type { LabUpgrade, LabUpgradeAnswer, ListenLabOptions } from "./listen.js";
export {
  LAB_SOAP_CONTENT_TYPE,
  createLabHttpServer,
  labHeader,
  readLabSoapAction,
  sendLabHttp,
} from "./http.js";
export type {
  LabFetch,
  LabFetchInit,
  LabFetchResponse,
  LabHttpAnswer,
  LabHttpAnswerEntry,
  LabHttpEntry,
  LabHttpExchange,
  LabHttpFailure,
  LabHttpHeadEntry,
  LabHttpHeader,
  LabHttpIncoming,
  LabHttpOutgoing,
  LabHttpReceived,
  LabHttpReceivedEntry,
  LabHttpRequestEntry,
  LabHttpSent,
  LabHttpServer,
  LabHttpServerOptions,
  LabHttpSilenceFailure,
  LabHttpWaitFailure,
  LabNodeRequest,
  LabNodeResponse,
  SendLabHttpOptions,
} from "./http.js";
