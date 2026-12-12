// The Lab (#32): raw OCPP-J over WebSocket, in both roles, for tests that must
// send what a conforming endpoint never would. Isolated from `rpc`: nothing
// here opens a session, validates a payload or correlates by anything but id.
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
