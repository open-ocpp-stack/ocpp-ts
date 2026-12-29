import assert from "node:assert/strict";
import { Rolldown } from "vite-plus/pack";
import { publint } from "publint";
import { formatMessage } from "publint/utils";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { checkBoundaries, checkRuntimeDependencies } from "./check-boundaries.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const sdk = join(root, "packages", "sdk");
const require = createRequire(import.meta.url);
// TypeScript 7 exports its manifest but not its executable.
const typescript = require.resolve("typescript/package.json");
const tsc = join(dirname(typescript), require(typescript).bin.tsc);
const tsc6 = require.resolve("@typescript/typescript6/bin/tsc6");
// The oldest TypeScript that the packages support, without `skipLibCheck`.
const tscFloor = require.resolve("typescript-5.7/bin/tsc");
const name = "@open-ocpp-stack/ocpp-ts";
const { version } = JSON.parse(readFileSync(join(sdk, "package.json"), "utf8"));
const provenance = ["capabilities.json", "NOTICE.md", "sources.json"];
// The vendored schemas and the derived ones ship verbatim, with their manifest
// and notice.
const packedPath = (path) => path.replace(/^packages\/sdk\//, "");
const manifestFiles = (directory) =>
  JSON.parse(readFileSync(join(sdk, directory, "manifest.json"), "utf8")).files;

/** Reads each schema through its public path, by the manifest, and the notices (#500). */
const schemaFiles = `
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import authorize from "${name}/schemas/v16/Authorize.json" with { type: "json" };
import manifest from "${name}/schemas/manifest.json" with { type: "json" };
const read = (path) => readFileSync(fileURLToPath(import.meta.resolve("${name}/" + path)));
const published = manifest.files.filter(({ path, sha256 }) =>
  createHash("sha256").update(read(path.replace("packages/sdk/", ""))).digest("hex") === sha256);
console.log(JSON.stringify({
  title: authorize.title,
  files: manifest.files.length,
  published: published.length,
  notices: ["schemas/NOTICE.md", "provenance/NOTICE.md"].map((path) => read(path).length > 0),
}));
`;
const schemaFilesResult = {
  title: "AuthorizeRequest",
  files: manifestFiles("schemas").length,
  published: manifestFiles("schemas").length,
  notices: [true, true],
};
// Compiled by each consumer: the type-only payload entry points resolve
// through the package name and agree with RequestOf.
const payloadTypes = [
  'import type { RequestOf, ResponseOf, SendPayloadOf } from "@open-ocpp-stack/ocpp-ts/model";',
  'import type * as v12 from "@open-ocpp-stack/ocpp-ts/model/v12";',
  'import type * as v15 from "@open-ocpp-stack/ocpp-ts/model/v15";',
  'import type * as v16 from "@open-ocpp-stack/ocpp-ts/model/v16";',
  'import type * as v201 from "@open-ocpp-stack/ocpp-ts/model/v201";',
  'import type * as v21 from "@open-ocpp-stack/ocpp-ts/model/v21";',
  'const boot12: v12.BootNotificationRequest = { chargePointVendor: "V", chargePointModel: "M" };',
  'const boot15: v15.CallRequests["BootNotification"] = { chargePointVendor: "V", chargePointModel: "M" };',
  'const booted12: v12.BootNotificationResponse = { status: "Accepted", heartbeatInterval: 300 };',
  'const booted15: v15.BootNotificationResponse = { status: "Accepted", currentTime: "2013-02-01T20:53:32Z", heartbeatInterval: 300 };',
  "// @ts-expect-error interval replaces heartbeatInterval in OCPP 1.6",
  'export const interval15: v15.BootNotificationResponse = { status: "Accepted", currentTime: "2013-02-01T20:53:32Z", heartbeatInterval: 300, interval: 300 };',
  'export const responses: [ResponseOf<"1.2", "BootNotification">, ResponseOf<"1.5", "BootNotification">] = [booted12, booted15];',
  "// @ts-expect-error OCPP 1.2 has no DataTransfer",
  'export type DataTransfer12 = RequestOf<"1.2", "DataTransfer">;',
  'export type DataTransfer15 = RequestOf<"1.5", "DataTransfer">;',
  'const boot16: v16.BootNotificationRequest = { chargePointVendor: "V", chargePointModel: "M" };',
  'const boot201: v201.CallRequests["BootNotification"] = {',
  '  chargingStation: { model: "M", vendorName: "V" },',
  '  reason: "PowerUp",',
  "};",
  'const reset21: v21.ResetRequest = { type: "ImmediateAndResume" };',
  "// @ts-expect-error ImmediateAndResume is new in OCPP 2.1",
  'export const reset201: v201.ResetRequest = { type: "ImmediateAndResume" };',
  'export const requests: [RequestOf<"1.2", "BootNotification">, RequestOf<"1.5", "BootNotification">, RequestOf<"1.6", "BootNotification">, RequestOf<"2.0.1", "BootNotification">, RequestOf<"2.1", "Reset">] = [boot12, boot15, boot16, boot201, reset21];',
  'export const stream21: SendPayloadOf<"2.1", "NotifyPeriodicEventStream"> = {',
  '  id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "1" }],',
  "};",
  "// @ts-expect-error SEND is new in OCPP 2.1",
  'export type Stream201 = SendPayloadOf<"2.0.1", "NotifyPeriodicEventStream">;',
  'import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";',
  'export const schemaVersion: "1.6" = schemas.version;',
  'import { schemas as schemas12 } from "@open-ocpp-stack/ocpp-ts/validation/v12";',
  'import { schemas as schemas15 } from "@open-ocpp-stack/ocpp-ts/validation/v15";',
  'export const legacyVersions: ["1.2", "1.5"] = [schemas12.version, schemas15.version];',
  'import { schemas as schemas201 } from "@open-ocpp-stack/ocpp-ts/validation/v201";',
  'import { schemas as schemas21 } from "@open-ocpp-stack/ocpp-ts/validation/v21";',
  'export const modernVersions: ["2.0.1", "2.1"] = [schemas201.version, schemas21.version];',
  "",
].join("\n");
// Compiled by each consumer: the codec narrows the frames by version, a frame
// takes a generated payload without a spread, and an observation is read-only.
const wireTypes = [
  'import { createWireInspector, encodeFrame } from "@open-ocpp-stack/ocpp-ts/wire";',
  'import type { FrameFor, WireObservation } from "@open-ocpp-stack/ocpp-ts/wire";',
  'import type { AuthorizeResponse } from "@open-ocpp-stack/ocpp-ts/model/v16";',
  'export const send21: FrameFor<"2.1"> = [6, "1", "NotifyPeriodicEventStream", {}];',
  "// @ts-expect-error SEND is new in OCPP 2.1",
  'export const send201: FrameFor<"2.0.1"> = [6, "1", "NotifyPeriodicEventStream", {}];',
  "// @ts-expect-error CALLRESULTERROR is new in OCPP 2.1",
  'encodeFrame([5, "1", "GenericError", "", {}], { version: "2.0.1" });',
  'const response16: AuthorizeResponse = { idTagInfo: { status: "Accepted" } };',
  'encodeFrame([3, "1", response16], { version: "1.6" });',
  "export const inspector = createWireInspector({",
  '  capture: "raw",',
  "  onObservation: (observation: WireObservation) => {",
  "    // @ts-expect-error an observation is read-only",
  '    observation.raw = "";',
  "  },",
  "});",
  "",
].join("\n");
// Compiled by each consumer, which emits declarations: the inferred types of
// these exports name only what the entry points give, and none is elided to
// `any`. Inferred are an offer, endpoints, the sessions of a memory connection,
// events returned whole, captured content and the options of an endpoint.
const declarationTypes = [
  'import { createCsms, createStation, defineOffer, onEvent } from "@open-ocpp-stack/ocpp-ts/rpc";',
  'import { acceptMemory, connectMemory, createMemoryLink } from "@open-ocpp-stack/ocpp-ts/transports/memory";',
  "import type {",
  "  CapturedContent, CompatibilityOptions, Endpoint, NegotiatedSession, Offer, SessionEvent,",
  '} from "@open-ocpp-stack/ocpp-ts/rpc";',
  'import { defineCompatibilityProfile } from "@open-ocpp-stack/ocpp-ts/compatibility";',
  'import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";',
  'type CompatibilityEvent = Extract<SessionEvent, { type: "compatibility" }>;',
  "type OfferOptions = Parameters<typeof defineOffer>[0];",
  "export const tagged = (event: SessionEvent, station: string) => ({ ...event, station });",
  "export const taggedCompatibility = (event: CompatibilityEvent) => ({ ...event });",
  "export const rulesOf = (event: CompatibilityEvent) => event.rules;",
  "export const firstRule = ({ rules }: CompatibilityEvent) => rules[0];",
  "export const appliedRules = ({ rules }: CompatibilityEvent) =>",
  '  rules.filter(({ status }) => status === "applied");',
  "export const failureOf = ({ failure }: CompatibilityEvent) => failure;",
  'type CompatibilityCapture = Extract<CapturedContent, { type: "compatibility" }>;',
  "export const capturedOf = ({ event, original, normalized }: CompatibilityCapture) =>",
  "  ({ failure: event.failure, original, normalized });",
  "export const captured: unknown[] = [];",
  "export const profile = defineCompatibilityProfile({",
  '  id: "example",',
  '  appliesTo: { versions: ["1.6"] },',
  "  rules: [{",
  '    id: "null-iccid", action: "BootNotification", direction: "incoming-request",',
  '    path: "/iccid", behavior: "remove-null-optional-property", reason: "Documented",',
  "  }],",
  "});",
  'export const options = { mode: "audit", profiles: [profile] } satisfies CompatibilityOptions;',
  "export const offer = defineOffer({",
  '  version: "1.6", binding: "json", schemas, compatibility: options,',
  "  capture: (content) => {",
  '    if (content.type === "compatibility") captured.push(capturedOf(content));',
  "  },",
  "});",
  "export const copiedOptions = (given: OfferOptions) => ({ ...given });",
  "export const compatibilityOf = (given: OfferOptions) => given.compatibility;",
  'export const station: Endpoint<"station", readonly [Offer<"1.6">]> =',
  "  createStation({ offers: [offer] });",
  'export const csms: Endpoint<"csms", readonly [Offer<"1.6">]> = createCsms({ offers: [offer] });',
  "export const observe = (session: NegotiatedSession) =>",
  '  onEvent(session, "compatibility", () => {});',
  "export const sameEvent = (event: SessionEvent) => event;",
  'export const frameEvent = (event: SessionEvent) => (event.type === "frame" ? event : undefined);',
  'import type { EndpointEvent } from "@open-ocpp-stack/ocpp-ts/rpc";',
  "export const sameEndpointEvent = (event: EndpointEvent) => event;",
  "export const endedEvent = (event: EndpointEvent) =>",
  '  (event.type === "session-ended" ? event : undefined);',
  "export const endpointFrame = (event: EndpointEvent) =>",
  '  (event.type === "frame" ? { ...event } : undefined);',
  "export const inferredStation = createStation({ offers: [offer] });",
  "export const inferredCsms = createCsms({ offers: [offer] });",
  "export const connection = connectMemory(inferredStation, inferredCsms);",
  'export const alone = acceptMemory(inferredCsms, createMemoryLink(), { version: "1.6", identity: "CP1" });',
  "export const aloneSession = alone.ok ? alone.value : undefined;",
  "export const stationSession = connection.ok ? connection.value.station : undefined;",
  "export const copiedEndpointOptions = (given: Parameters<typeof createCsms>[0]) => ({ ...given });",
  // The vendor actions of an offer, which its endpoints and sessions carry, and
  // functions around `call` and `onCalls`.
  'import { defineAction } from "@open-ocpp-stack/ocpp-ts/validation";',
  'import { call, onCall, onCalls } from "@open-ocpp-stack/ocpp-ts/rpc";',
  'import type { CallArguments, CallHandlers, OutgoingAction, Session as SessionType, SessionOf } from "@open-ocpp-stack/ocpp-ts/rpc";',
  'const anything = { $schema: "http://json-schema.org/draft-04/schema#", type: "object" } as const;',
  'export const ping = defineAction<"VendorPing", { at: string }, { alive: boolean }>({',
  '  action: "VendorPing", request: anything, response: anything,',
  '  routes: [{ sender: "station", receiver: "csms" }],',
  "});",
  "export const vendorOffer = defineOffer({",
  '  version: "1.6", binding: "json", schemas, extensions: { actions: [ping] },',
  "});",
  "export const vendorStation = createStation({ offers: [vendorOffer] });",
  "export const sameSession = (session: SessionOf<typeof vendorStation>) => session;",
  "export const pinged = (session: SessionOf<typeof vendorStation>) =>",
  '  call(session, "VendorPing", { at: "" });',
  'type Station16 = SessionType<"1.6", "json", "station">;',
  // A declaration: TypeScript 5.7 cannot name the type of an arrow function here.
  "export function request<const A extends OutgoingAction<Station16>>(",
  "  session: Station16, ...args: CallArguments<Station16, A>",
  ") {",
  "  return call<Station16, A>(session, ...args);",
  "}",
  // Silence, a reply of `/rpc/testing` that the type of a handler takes.
  'import { noReply } from "@open-ocpp-stack/ocpp-ts/rpc/testing";',
  'export const silent = (session: Station16) => onCall(session, "Reset", () => noReply());',
  "export const handlers = {",
  '  Reset: ({ type }) => ({ status: type === "Hard" ? "Accepted" : "Rejected" }),',
  "} satisfies CallHandlers<Station16>;",
  "export const registered = (session: Station16) => onCalls(session, handlers);",
  // The WebSocket transport: a connection, a listener, the adapters and the
  // options of each, inferred.
  "import {",
  "  bunServerAdapter, close, connectWebSocket, globalClient, listenWebSocket, retryBackOff,",
  '} from "@open-ocpp-stack/ocpp-ts/transports/websocket";',
  "export const connectStation = () =>",
  '  connectWebSocket(inferredStation, { url: "ws://127.0.0.1/ocpp", identity: "CP1", client: globalClient() });',
  "export const connected = async () => {",
  "  const result = await connectStation();",
  "  return result.ok ? result.value : result.error;",
  "};",
  "export const reconnecting = () =>",
  '  connectWebSocket(inferredStation, { url: "ws://127.0.0.1/ocpp", identity: "CP2", client: globalClient(),',
  "    reconnect: { backoff: retryBackOff({ waitMinimum: 1000, randomRange: 500, repeatTimes: 3 }) } });",
  "export const stop = async () => {",
  "  const result = await reconnecting();",
  "  if (result.ok) await close(result.value, { drain: 5000 });",
  "  return result.ok ? result.value.state : result.error.kind;",
  "};",
  // Its failure is named in the declaration.
  'import { encodeStationIdentity } from "@open-ocpp-stack/ocpp-ts/transports/websocket";',
  'export const checkIdentity = (identity: string) => encodeStationIdentity(identity, ["1.6", "2.0.1"]);',
  "export const bunServer = () => bunServerAdapter();",
  "export const bunHandlers = () => ({ fetch: bunServer().fetch, websocket: bunServer().websocket });",
  "export const listenBun = () => listenWebSocket(inferredCsms, { server: bunServer() });",
  "export const copiedConnectOptions = (given: Parameters<typeof connectWebSocket>[1]) => ({ ...given });",
  "export const copiedListenOptions = (given: Parameters<typeof listenWebSocket>[1]) => ({ ...given });",
  // The security profiles: a station's configuration and a listener's `authorize`.
  "import type {",
  "  Authorize, WebSocketConfigurationError, WebSocketSecurity,",
  '} from "@open-ocpp-stack/ocpp-ts/transports/websocket";',
  'export const profile2: WebSocketSecurity = { profile: 2, password: () => "secret" };',
  "export const connectSecure = () => connectWebSocket(inferredStation, {",
  '  url: "wss://127.0.0.1/ocpp", identity: "CP1", client: globalClient(), security: profile2,',
  "});",
  "export const refusedReason = (error: WebSocketConfigurationError) => error.reason;",
  "export const authorize: Authorize = (request) => ({ ok: request.secure && request.credentials !== undefined });",
  "export const listenSecure = () =>",
  "  listenWebSocket(inferredCsms, { server: bunServer(), security: { profile: 2 }, authorize });",
  // A custom client adapter, typed from the entry point alone.
  'import type { ClientAdapter, ClientOutcome } from "@open-ocpp-stack/ocpp-ts/transports/websocket";',
  "export const customClient: ClientAdapter = { open: (_url, _protocols, limits, done) => {",
  "  const bound: number | undefined = limits.maxBufferedBytes;",
  "  void bound;",
  '  done({ kind: "network" } satisfies ClientOutcome);',
  "  return () => undefined;",
  "} };",
  // A custom server adapter and its sockets, typed from the entry point alone.
  "import type {",
  "  AcceptedSocket, ClientSocket, ServerAdapter, Socket, SocketListener, UpgradeRequest,",
  '} from "@open-ocpp-stack/ocpp-ts/transports/websocket";',
  "export const refuseUpgrade = (request: UpgradeRequest) => request.refuse(503);",
  "export const customServer: ServerAdapter = {",
  "  listen: (_upgrade: (request: UpgradeRequest) => void) => () => undefined,",
  "};",
  "export const acceptedPath = (socket: AcceptedSocket) => socket.connection.path;",
  "export const clientProtocol = (socket: ClientSocket) => socket.protocol;",
  "export const listenTo = (socket: Socket, listener: SocketListener) => socket.listen(listener);",
  // SEND is new in OCPP 2.1: send compiles on a 2.1 session only.
  'import { send } from "@open-ocpp-stack/ocpp-ts/rpc";',
  'import type { SendPayloadOf } from "@open-ocpp-stack/ocpp-ts/model";',
  'import type { Session } from "@open-ocpp-stack/ocpp-ts/rpc";',
  'const stream: SendPayloadOf<"2.1", "NotifyPeriodicEventStream"> = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "1" }] };',
  'export async function sendOn21(session: Session<"2.1", "json", "station">): Promise<boolean> {',
  '  return (await send(session, "NotifyPeriodicEventStream", stream)).ok;',
  "}",
  'export async function sendOn16(session: Session<"1.6", "json", "station">): Promise<void> {',
  "  // @ts-expect-error SEND is new in OCPP 2.1",
  '  await send(session, "NotifyPeriodicEventStream", stream);',
  "}",
  'export async function sendOn201(session: Session<"2.0.1", "json", "station">): Promise<void> {',
  "  // @ts-expect-error SEND is new in OCPP 2.1",
  '  await send(session, "NotifyPeriodicEventStream", stream);',
  "}",
  "",
].join("\n");
// Run by each consumer: the JSON imports of a schema set load without any
// runtime warning, and the validator uses them.
const schemaSet = [
  'import { createValidator } from "@open-ocpp-stack/ocpp-ts/validation";',
  'import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";',
  'const validator = createValidator({ version: "1.6", schemas });',
  "console.log(JSON.stringify({",
  "  version: schemas.version,",
  "  requests: Object.keys(schemas.request).length,",
  "  frozen: Object.isFrozen(schemas.request.Authorize),",
  '  valid: validator.validate("Authorize", "request", { idTag: "A" }).ok,',
  '  code: validator.safeParse("Authorize", "request", {}).error?.code,',
  "}));",
  "",
].join("\n");
// Run by each consumer for the versions whose schemas this project derives:
// heartbeatInterval is the property OCPP 1.6 renamed to interval.
const legacySchemaSet = (entry, version) =>
  [
    'import { createValidator } from "@open-ocpp-stack/ocpp-ts/validation";',
    'import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/' + entry + '";',
    'import { decodeFrame, encodeFrame } from "@open-ocpp-stack/ocpp-ts/wire";',
    "const version = " + JSON.stringify(version) + ";",
    "const validator = createValidator({ version, schemas });",
    'const boot = { status: "Accepted", currentTime: "2013-02-01T20:53:32.486Z" };',
    'const parse = (payload) => validator.safeParse("BootNotification", "response", payload);',
    'const call = JSON.stringify([2, "1", "Authorize", { idTag: "A" }]);',
    "const decoded = decodeFrame(call, { version });",
    "console.log(JSON.stringify({",
    "  version: schemas.version,",
    "  requests: Object.keys(schemas.request).length,",
    "  frozen: Object.isFrozen(schemas.request.Authorize),",
    "  valid: parse({ ...boot, heartbeatInterval: 300 }).ok,",
    "  intervalAdded: parse({ ...boot, heartbeatInterval: 300, interval: 300 }).error?.code,",
    "  intervalInstead: parse({ ...boot, interval: 300 }).error?.code,",
    "  roundTrip: decoded.ok && encodeFrame(decoded.frame, { version }).raw === call,",
    "}));",
    "",
  ].join("\n");
const legacyResult = (version, requests, intervalInstead) => ({
  version,
  requests,
  frozen: true,
  valid: true,
  intervalAdded: "FormationViolation",
  intervalInstead,
  roundTrip: true,
});
const modernSchemaSet = (entry, version) =>
  [
    'import { createValidator } from "@open-ocpp-stack/ocpp-ts/validation";',
    'import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/' + entry + '";',
    "const version = " + JSON.stringify(version) + ";",
    "const validator = createValidator({ version, schemas });",
    "const boot = (model) =>",
    '  validator.safeParse("BootNotification", "request", {',
    '    reason: "PowerUp",',
    '    chargingStation: { model, vendorName: "V" },',
    "  });",
    'const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "1" }] };',
    'const send = (payload) => validator.safeParse("NotifyPeriodicEventStream", "send", payload);',
    "console.log(JSON.stringify({",
    "  version: schemas.version,",
    "  requests: Object.keys(schemas.request).length,",
    "  sends: Object.keys(schemas.send),",
    "  frozen: Object.isFrozen(schemas.request.Authorize),",
    '  valid: boot("M").ok,',
    "  wrongType: boot(1).error?.code,",
    '  missing: validator.safeParse("BootNotification", "request", {}).error?.code,',
    "  ...(version === '2.1' && { send: send(stream).ok, emptySend: send({}).error?.code }),",
    "}));",
    "",
  ].join("\n");
const modernResult = (version, requests, sends) => ({
  version,
  requests,
  sends,
  frozen: true,
  valid: true,
  wrongType: "TypeConstraintViolation",
  missing: "OccurrenceConstraintViolation",
});
// Run by each consumer: every frame kind on every version. The outcomes are the
// decoder's, then the encoder's: a frame both accept comes back as the same text.
const frameTexts = [
  '[2,"1","Heartbeat",{}]',
  '[3,"1",{}]',
  '[4,"1","GenericError","d",{}]',
  '[5,"1","GenericError","d",{}]',
  '[6,"1","NotifyPeriodicEventStream",{"id":1}]',
];
const wireCodec = [
  'import { decodeFrame, encodeFrame } from "@open-ocpp-stack/ocpp-ts/wire";',
  "const texts = " + JSON.stringify(frameTexts) + ";",
  "const outcome = (raw, version) => {",
  "  const decoded = decodeFrame(raw, { version });",
  "  const encoded = encodeFrame(JSON.parse(raw), { version });",
  "  const same = decoded.ok && encodeFrame(decoded.frame, { version }).raw === raw;",
  "  return [",
  '    decoded.ok ? (same ? "same text" : "changed text") : decoded.diagnostic.reason,',
  '    encoded.ok ? (encoded.raw === raw ? "same text" : "changed text") : encoded.reason,',
  "  ];",
  "};",
  'const versions = ["1.2", "1.5", "1.6", "2.0.1", "2.1"];',
  "console.log(JSON.stringify(Object.fromEntries(",
  "  versions.map((version) => [version, texts.map((raw) => outcome(raw, version))]),",
  ")));",
  "",
].join("\n");
const sameText = ["same text", "same text"];
const unsupported = ["unsupported-message-type", "unsupported-message-type"];
// CALLRESULTERROR (5) and SEND (6) exist in OCPP 2.1 only.
const before21 = [sameText, sameText, sameText, unsupported, unsupported];
const wireCodecResult = {
  1.2: before21,
  1.5: before21,
  1.6: before21,
  "2.0.1": before21,
  2.1: [sameText, sameText, sameText, sameText, sameText],
};
// Run by each consumer: the inspector keeps the text it is given. Encoding the
// decoded frame would rewrite this one (spaces, 1.0, escape, duplicate member).
const observedTexts = [
  ' [ 2 ,"1", "DataTransfer",{"n":1.0,"n":2e0,"unknown":"\\u00e9\u{1f600}"} ]\n',
  "not JSON",
];
const wireInspection = [
  'import { createWireInspector, decodeFrame, encodeFrame } from "@open-ocpp-stack/ocpp-ts/wire";',
  "const texts = " + JSON.stringify(observedTexts) + ";",
  "const errors = [];",
  'const connection = { id: "A" };',
  "const observe = (options, raw) => {",
  "  let observation;",
  "  const onObservation = (value) => { observation = value; };",
  "  const onError = (error) => { errors.push(String(error)); };",
  '  const context = { direction: "station-to-csms", version: "2.1", connection };',
  "  createWireInspector({ ...options, onObservation, onError }).observe(raw, context);",
  "  return observation;",
  "};",
  "const decoded = decodeFrame(texts[0], { version: '2.1' });",
  "const result = {",
  "  observed: texts.map((raw) => {",
  '    const captured = observe({ capture: "raw" }, raw);',
  "    return {",
  "      sameText: captured.raw === raw,",
  "      truncated: captured.truncated,",
  "      frozen: Object.isFrozen(captured) && Object.isFrozen(captured.metadata),",
  "      sameConnection: captured.connection === connection,",
  "      metadata: captured.metadata,",
  '      rawByDefault: "raw" in observe({}, raw),',
  "    };",
  "  }),",
  "  reencodedText: decoded.ok && encodeFrame(decoded.frame, { version: '2.1' }).raw === texts[0],",
  "  connection,",
  "  errors,",
  "};",
  "console.log(JSON.stringify(result));",
  "",
].join("\n");
const observed = (metadata) => ({
  sameText: true,
  truncated: false,
  frozen: true,
  sameConnection: true,
  metadata,
  rawByDefault: false,
});
const wireInspectionResult = {
  observed: [
    observed({ messageType: 2, messageId: "1", action: "DataTransfer" }),
    observed({ diagnostic: "invalid-json" }),
  ],
  reencodedText: false,
  connection: { id: "A" },
  errors: [],
};
// Run by each consumer: virtual time settles a long promise chain before the
// next task on this runtime, and then lets the process end.
const testingControls = [
  'import { createSeededIds, createVirtualTime } from "@open-ocpp-stack/ocpp-ts/testing";',
  'const time = createVirtualTime({ start: new Date("2026-01-01T00:00:00Z") });',
  "const ran = [];",
  "const schedule = (delayMs, name) => time.scheduler.schedule(delayMs, async () => {",
  "  ran.push(name);",
  "  for (let turn = 0; turn < 5000; turn += 1) await null;",
  '  ran.push(name + " settled at " + time.clock.now());',
  "});",
  'schedule(86_400_000, "second");',
  'schedule(10, "first");',
  "await time.advance(86_400_000);",
  "const ids = createSeededIds(0);",
  "console.log(JSON.stringify({ ran, date: time.clock.date(), id: ids.next() }));",
  "",
].join("\n");
const testingControlsResult = {
  ran: ["first", "first settled at 10", "second", "second settled at 86400000"],
  date: "2026-01-02T00:00:00.000Z",
  id: "e220a839-7b1d-4daf-ae78-9e6aa1b965f4",
};
// Run by each consumer: frames, injected faults and the end of a memory link,
// on virtual time, across the public entry points.
const memoryLink = [
  'import { createVirtualTime } from "@open-ocpp-stack/ocpp-ts/testing";',
  'import { createMemoryLink } from "@open-ocpp-stack/ocpp-ts/transports/memory";',
  "const time = createVirtualTime();",
  "const faults = [",
  '  { kind: "delay", ms: 10 },',
  '  { kind: "drop" },',
  '  { kind: "duplicate" },',
  '  { kind: "delay", ms: 60_000 },',
  "];",
  "const link = createMemoryLink({",
  "  scheduler: time.scheduler,",
  '  intercept: ({ from, index }) => (from === "station" && faults[index]) || { kind: "deliver" },',
  "});",
  "const events = [];",
  "const listen = (side) => link[side].subscribe({",
  '  message: (raw) => events.push([time.clock.now(), side, raw].join(" ")),',
  '  closed: (cause) => events.push([time.clock.now(), side, "closed", cause.message].join(" ")),',
  "});",
  'await link.csms.write("kept");',
  'listen("station");',
  'listen("csms");',
  'for (const raw of ["late", "lost", "twice", "never"]) await link.station.write(raw);',
  "await time.advance(10);",
  'link.disconnect(new Error("cable cut"));',
  "const { pending } = time;",
  "await time.advance(60_000);",
  'const refused = await link.csms.write("refused").catch(({ message }) => message);',
  "console.log(JSON.stringify({ events, pending, connected: link.connected, refused }));",
  "",
].join("\n");
const memoryLinkResult = {
  events: [
    "0 station kept",
    "0 csms twice",
    "0 csms twice",
    "10 csms late",
    "10 station closed cable cut",
    "10 csms closed cable cut",
  ],
  pending: 0,
  connected: false,
  refused: "The link is disconnected",
};
// Run by each consumer: the errors that listeners throw are uncaught, and hold
// back neither the later frame nor the end told to the other side. Its
// recorder would hide the errors of any other script run in the same process.
const memoryLinkErrors = [
  'import { createVirtualTime } from "@open-ocpp-stack/ocpp-ts/testing";',
  'import { createMemoryLink } from "@open-ocpp-stack/ocpp-ts/transports/memory";',
  "const time = createVirtualTime();",
  "const link = createMemoryLink();",
  "const events = [];",
  'process.on("uncaughtException", ({ message }) => events.push("uncaught " + message));',
  "const listen = (side) => link[side].subscribe({",
  "  message: (raw) => {",
  '    events.push([side, raw].join(" "));',
  '    if (raw === "bad") throw new Error("message failed");',
  "  },",
  "  closed: (cause) => {",
  '    events.push([side, "closed", cause.message].join(" "));',
  '    if (side === "station") throw new Error("closed failed");',
  "  },",
  "});",
  'listen("station");',
  'listen("csms");',
  'await Promise.all(["bad", "good"].map((raw) => link.csms.write(raw)));',
  "await time.advance(0);",
  'link.disconnect(new Error("cable cut"));',
  "await time.advance(0);",
  "console.log(JSON.stringify(events));",
  "",
].join("\n");
const memoryLinkErrorsResult = [
  "station bad",
  "uncaught message failed",
  "station good",
  "station closed cable cut",
  "uncaught closed failed",
  "csms closed cable cut",
];
// Run by each consumer: a station and a CSMS exchange messages on each JSON
// edition, on virtual time. Only 2.1 has SEND and CALLRESULTERROR.
const rpcExchange = readFileSync(join(root, "scripts", "consumer-rpc-exchange.mjs"), "utf8");
// Run by each consumer once its dependency tree is checked: the WebSocket
// examples, compiled, exchange a BootNotification over a loopback port. Node
// runs them with `ws`, installed then, and once more with the station on its
// global WebSocket (`globalClient`); Bun with `Bun.serve` and its global
// WebSocket. The port is left out of what they print.
const websocketExamples = ["websocket-csms.ts", "websocket-station.ts"];
const websocketExchange = {
  node: {
    csms: [
      "csms: listening on ws://127.0.0.1:<port>/ocpp (Node with ws, all)",
      "csms: connection opened (CP1)",
      "csms: BootNotification answered on 1.6",
      "csms: connection closed (1000)",
    ],
    station: [
      "station: connecting to ws://127.0.0.1:<port>/ocpp/CP1 offering ocpp1.6 (Node, ws)",
      "station: connected with ocpp1.6",
      "station: BootNotification Accepted",
    ],
  },
  nodeGlobal: {
    csms: [
      "csms: listening on ws://127.0.0.1:<port>/ocpp (Node with ws, all)",
      "csms: connection opened (CP1)",
      "csms: BootNotification answered on 1.6",
      "csms: connection closed (1000)",
    ],
    station: [
      "station: connecting to ws://127.0.0.1:<port>/ocpp/CP1 offering ocpp1.6 (Node, global WebSocket)",
      "station: connected with ocpp1.6",
      "station: BootNotification Accepted",
    ],
  },
  bun: {
    csms: [
      "csms: listening on ws://127.0.0.1:<port>/ocpp (Bun.serve, all)",
      "csms: connection opened (CP1)",
      "csms: BootNotification answered on 1.6",
      "csms: connection closed (1000)",
    ],
    station: [
      "station: connecting to ws://127.0.0.1:<port>/ocpp/CP1 offering ocpp1.6 (Bun, global WebSocket)",
      "station: connected with ocpp1.6",
      "station: BootNotification Accepted",
    ],
  },
};
const exchangeResult = ({ csms, station }) => ({
  csms: { code: 0, lines: csms, errors: "" },
  station: { code: 0, lines: station, errors: "" },
});
const heartbeatAt = (seconds) => ({ currentTime: "2026-01-01T00:00:" + seconds + "Z" });
const exchanged = (send, callResultError) => ({
  concurrent: [heartbeatAt("00.000"), heartbeatAt("00.000"), { status: "Accepted" }],
  aborted: ["writing", "canceled"],
  abortedOutcomes: [heartbeatAt("00.000"), "canceled"],
  timeout: "outcome-unknown response-deadline",
  duplicated: { status: "Accepted" },
  noReply: {
    ignored: ["outcome-unknown response-deadline"],
    withheld: 18,
    raw: { status: "Rejected" },
  },
  send,
  callResultError,
  disconnected: ["outcome-unknown closed", "closed"],
  reconnected: [heartbeatAt("18.500"), { status: "Accepted" }],
  events: ["1500 station late-response late Heartbeat", "1500 csms late-response duplicate Reset"],
  pending: 0,
});
const rpcExchangeResult = {
  1.6: exchanged("unsupported-action", "unsupported-version"),
  "2.0.1": exchanged("unsupported-action", "unsupported-version"),
  2.1: exchanged(
    { taken: true, received: [[{ t: 0, v: "1" }]] },
    { receipt: { taken: true, replaced: false }, refused: [["Heartbeat", "FormatViolation"]] },
  ),
};
// Run by each consumer: what `connectWebSocket` hands a client adapter of its own, which
// opens nothing. The bound of the bytes held unsent comes resolved, its default included.
const clientLimits = [
  'import { createStation, defineOffer } from "@open-ocpp-stack/ocpp-ts/rpc";',
  'import { connectWebSocket } from "@open-ocpp-stack/ocpp-ts/transports/websocket";',
  'import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";',
  "const handed = [];",
  "const client = { open(_url, _protocols, limits, done) {",
  "  handed.push(limits);",
  '  queueMicrotask(() => done({ kind: "network" }));',
  "  return () => {};",
  "} };",
  'const station = createStation({ offers: [defineOffer({ version: "1.6", binding: "json", schemas })] });',
  'const connect = (limits) => connectWebSocket(station, { url: "ws://h", identity: "CP1", client, limits });',
  "await connect(undefined);",
  "await connect({ maxFrameBytes: 1024, maxBufferedBytes: 2048 });",
  "console.log(JSON.stringify(handed));",
  "",
].join("\n");
const clientLimitsResult = [
  { maxFrameBytes: 1_048_576, maxBufferedBytes: 4_194_304 },
  { maxFrameBytes: 1024, maxBufferedBytes: 2048 },
];
// Run by each consumer: the identity of a station, checked before any connection, with
// the verdict of `connectWebSocket`, whose client only tells the URLs it is asked for.
const stationIdentity = [
  'import { createStation, defineOffer } from "@open-ocpp-stack/ocpp-ts/rpc";',
  'import { connectWebSocket, encodeStationIdentity } from "@open-ocpp-stack/ocpp-ts/transports/websocket";',
  'import { schemas as schemas16 } from "@open-ocpp-stack/ocpp-ts/validation/v16";',
  'import { schemas as schemas201 } from "@open-ocpp-stack/ocpp-ts/validation/v201";',
  "const offers = {",
  '  1.6: defineOffer({ version: "1.6", binding: "json", schemas: schemas16 }),',
  '  "2.0.1": defineOffer({ version: "2.0.1", binding: "json", schemas: schemas201 }),',
  "};",
  "const urls = [];",
  "const client = { open(url, _protocols, _limits, done) {",
  "  urls.push(url);",
  '  queueMicrotask(() => done({ kind: "network" }));',
  "  return () => {};",
  "} };",
  "const verdict = (result) => (result.ok ? result.value : result.error.reason);",
  "const seen = [];",
  'for (const versions of [["1.6"], ["2.0.1"], ["1.6", "2.0.1"]]) {',
  '  for (const identity of ["RDAM 1", "CP|1", "CP:1", "a".repeat(48), "a".repeat(49), ""]) {',
  "    const checked = encodeStationIdentity(identity, versions);",
  "    const station = createStation({ offers: versions.map((version) => offers[version]) });",
  "    urls.length = 0;",
  '    const connected = await connectWebSocket(station, { url: "ws://h", identity, client });',
  "    // Refused alike and without a connection, or dialled at the segment it gives.",
  '    const same = checked.ok ? urls[0] === "ws://h/" + checked.value',
  "      : urls.length === 0 && JSON.stringify(connected) === JSON.stringify(checked);",
  '    seen.push([versions.join(), verdict(checked).replace(/^a+$/, (all) => "a*" + all.length), same].join(" "));',
  "  }",
  "}",
  "console.log(JSON.stringify(seen));",
  "",
].join("\n");
const stationIdentityResult = [
  ...["RDAM%201", "CP%7C1", "CP%3A1", "a*48", "a*49", "missing"].map((is) => `1.6 ${is} true`),
  ...["2.0.1", "1.6,2.0.1"].flatMap((versions) =>
    ["malformed", "CP%7C1", "malformed", "a*48", "too-long", "missing"].map(
      (is) => `${versions} ${is} true`,
    ),
  ),
];
// A script whose process has not ended by itself by then fails.
const consumerScriptTimeoutMs = 60_000;
// Each script runs alone, in its own process: a schema set is loaded alone.
const consumerScripts = new Map([
  // heartbeatInterval is optional in OCPP 1.2 and required in OCPP 1.5.
  [
    "schema-set-v12",
    {
      source: legacySchemaSet("v12", "1.2"),
      expected: legacyResult("1.2", 18, "FormationViolation"),
    },
  ],
  [
    "schema-set-v15",
    {
      source: legacySchemaSet("v15", "1.5"),
      expected: legacyResult("1.5", 24, "OccurenceConstraintViolation"),
    },
  ],
  [
    "schema-set-v16",
    {
      source: schemaSet,
      expected: {
        version: "1.6",
        requests: 39,
        frozen: true,
        valid: true,
        code: "OccurenceConstraintViolation",
      },
    },
  ],
  [
    "schema-set-v201",
    { source: modernSchemaSet("v201", "2.0.1"), expected: modernResult("2.0.1", 64, []) },
  ],
  [
    "schema-set-v21",
    {
      source: modernSchemaSet("v21", "2.1"),
      expected: {
        ...modernResult("2.1", 90, ["NotifyPeriodicEventStream"]),
        send: true,
        emptySend: "OccurrenceConstraintViolation",
      },
    },
  ],
  ["wire-codec", { source: wireCodec, expected: wireCodecResult }],
  ["wire-inspection", { source: wireInspection, expected: wireInspectionResult }],
  ["testing-controls", { source: testingControls, expected: testingControlsResult }],
  ["memory-link", { source: memoryLink, expected: memoryLinkResult }],
  ["memory-link-errors", { source: memoryLinkErrors, expected: memoryLinkErrorsResult }],
  ["client-limits", { source: clientLimits, expected: clientLimitsResult }],
  ["station-identity", { source: stationIdentity, expected: stationIdentityResult }],
  ["rpc-exchange", { source: rpcExchange, expected: rpcExchangeResult }],
  ["schema-files", { source: schemaFiles, expected: schemaFilesResult }],
]);
const entryPoints = new Map([
  [".", "index"],
  ["./compatibility", "compatibility/index"],
  ["./lab", "lab/index"],
  ["./model", "model/index"],
  ["./model/v12", "model/v12"],
  ["./model/v15", "model/v15"],
  ["./model/v16", "model/v16"],
  ["./model/v201", "model/v201"],
  ["./model/v21", "model/v21"],
  ["./rpc", "rpc/index"],
  ["./rpc/testing", "rpc/testing"],
  ["./rpc/transport", "rpc/transport"],
  ["./testing", "testing/index"],
  ["./wire", "wire/index"],
  ["./transports/memory", "transports/memory"],
  ["./transports/websocket", "transports/websocket/index"],
  ["./validation", "validation/index"],
  ["./validation/v12", "validation/v12"],
  ["./validation/v15", "validation/v15"],
  ["./validation/v16", "validation/v16"],
  ["./validation/v201", "validation/v201"],
  ["./validation/v21", "validation/v21"],
]);
/**
 * What the package exports as published, beside its modules (#500): by name or by
 * version, so that no other file of these directories becomes public.
 */
const exportedFiles = [
  "./provenance/NOTICE.md",
  "./schemas/NOTICE.md",
  "./schemas/manifest.json",
  "./schemas/v16/*.json",
  "./schemas/v201/*.json",
  "./schemas/v21/*.json",
];

function run(binary, arguments_, cwd = root, env = process.env) {
  try {
    return execFileSync(binary, arguments_, {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    throw new Error(
      binary +
        " " +
        arguments_.join(" ") +
        " failed\n" +
        (error.stdout ?? "") +
        (error.stderr ?? ""),
    );
  }
}

/** `ws` as the SDK develops against it, packed: Node consumers install it offline. */
function packWs(destination) {
  const manifest = createRequire(join(sdk, "package.json")).resolve("ws/package.json");
  const [packed] = JSON.parse(
    run(
      "npm",
      ["pack", "--json", "--ignore-scripts", "--pack-destination", destination, dirname(manifest)],
      sdk,
    ),
  );
  return join(destination, packed.filename);
}

/** Runs the WebSocket examples of a consumer, whose dependencies are checked. */
function exchangeOverWebSocket(directory, runtime, executable, env, wsArchive) {
  if (runtime === "node") {
    run(
      "npm",
      ["install", "--no-save", "--ignore-scripts", "--no-audit", "--no-fund", wsArchive],
      directory,
      env,
    );
  }
  const exchange = (arguments_, expected) => {
    const ran = spawnSync(executable, ["websocket-exchange.mjs", ...arguments_], {
      cwd: directory,
      env,
      encoding: "utf8",
      timeout: consumerScriptTimeoutMs,
    });
    const what = ["websocket-exchange.mjs", ...arguments_].join(" ");
    const cause = ran.error?.message ?? ran.signal ?? "exit code " + ran.status;
    assert.equal(ran.status, 0, what + " failed: " + cause + "\n" + ran.stderr);
    assert.equal(ran.stderr, "", what + " must print no warning");
    const result = JSON.parse(ran.stdout);
    assert.deepEqual(result, exchangeResult(expected), what);
    return result;
  };
  if (runtime === "bun") return exchange([], websocketExchange.bun);
  // Every Node.js of the engines range has a global WebSocket: the station
  // runs once on `ws`, once on `globalClient`.
  return {
    ws: exchange([], websocketExchange.node),
    global: exchange(["--client", "global"], websocketExchange.nodeGlobal),
  };
}

/**
 * Compiles the type tests of the SDK in `consumer`, where the package is
 * installed: what the declarations lose, such as the type of a private member,
 * fails here and nowhere else. An import of a source file becomes one of the
 * public entry point that it is, or of the installed file when it is internal.
 */
function verifyTypeTests(consumer) {
  const publicNames = new Map([...entryPoints].map(([key, path]) => [path, name + key.slice(1)]));
  const tests = join(sdk, "test");
  // Every test and helper is copied: only what a type test imports is compiled.
  const files = readdirSync(tests, { recursive: true }).filter((file) => file.endsWith(".ts"));
  assert(
    files.some((file) => file.endsWith(".types.ts")),
    "Expected the type tests of the SDK",
  );
  for (const file of files) {
    const source = readFileSync(join(tests, file), "utf8");
    const copy = join(consumer, "type-tests", file);
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(
      copy,
      source.replaceAll(
        /"((?:\.\.\/)+)src\/([\w./-]+)\.js"/g,
        (_, up, path) =>
          `"${publicNames.get(path) ?? `${up}node_modules/${name}/dist/${path}.js`}"`,
      ),
    );
  }
  const { compilerOptions } = JSON.parse(readFileSync(join(root, "tsconfig.json"), "utf8"));
  writeFileSync(
    join(consumer, "type-tests", "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        ...compilerOptions,
        noEmit: true,
        // The types of Node.js and `ws` are the only ones from the workspace.
        paths: { ws: [join(sdk, "node_modules", "@types", "ws", "index.d.mts")] },
        typeRoots: [join(root, "node_modules", "@types")],
      },
      include: ["**/*.types.ts"],
    }),
  );
  for (const compiler of [tsc, tsc6]) {
    run(process.execPath, [compiler, "-p", "type-tests"], consumer);
  }
}

function verifyConsumer(directory, archive, runtime, node = process.execPath, wsArchive) {
  const env = { ...process.env, PATH: [dirname(node), process.env.PATH].join(delimiter) };
  mkdirSync(directory);
  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({
      name: "external-m0-consumer",
      private: true,
      type: "module",
    }),
  );
  copyFileSync(
    join(root, "examples", "boot-notification.ts"),
    join(directory, "boot-notification.ts"),
  );
  for (const example of websocketExamples) {
    copyFileSync(join(root, "examples", example), join(directory, example));
  }
  copyFileSync(
    join(root, "scripts", "consumer-websocket-exchange.mjs"),
    join(directory, "websocket-exchange.mjs"),
  );
  writeFileSync(join(directory, "payload-types.ts"), payloadTypes);
  writeFileSync(join(directory, "wire-types.ts"), wireTypes);
  writeFileSync(join(directory, "declaration-types.ts"), declarationTypes);
  for (const [script, { source }] of consumerScripts) {
    writeFileSync(join(directory, script + ".mjs"), source);
  }

  if (runtime === "node") {
    run(
      "npm",
      ["install", "--engine-strict", "--ignore-scripts", "--no-audit", "--no-fund", archive],
      directory,
      env,
    );
  } else {
    run("bun", ["add", "--ignore-scripts", archive], directory, {
      ...process.env,
      BUN_INSTALL_CACHE_DIR: join(directory, "bun-cache"),
    });
  }

  const installed = join(directory, "node_modules", name);
  assert(lstatSync(installed).isDirectory(), "The SDK must be installed as a directory");
  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, version);
  assert.equal(manifest.type, "module");
  assert.equal(manifest.sideEffects, false);
  assert.equal(manifest.engines.node, "^22.13.0 || ^24.0.0 || ^26.0.0");
  assert.deepEqual(
    manifest.exports,
    Object.fromEntries([
      ...[...entryPoints].map(([key, path]) => [
        key,
        { types: "./dist/" + path + ".d.ts", import: "./dist/" + path + ".js" },
      ]),
      ...exportedFiles.map((path) => [path, path]),
    ]),
  );
  checkRuntimeDependencies(manifest);
  for (const { path, sha256 } of manifestFiles("derived-schemas")) {
    const bytes = readFileSync(join(installed, packedPath(path)));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256, path);
  }

  writeFileSync(
    join(directory, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        module: "NodeNext",
        target: "ES2024",
        verbatimModuleSyntax: true,
        types: [],
        declaration: true,
        outDir: "compiled",
      },
      files: [
        "boot-notification.ts",
        "declaration-types.ts",
        "payload-types.ts",
        "wire-types.ts",
        ...websocketExamples,
      ],
    }),
  );
  run(node, [tsc, "-p", "."], directory, env);
  run(
    node,
    [tsc6, "-p", ".", "--emitDeclarationOnly", "--outDir", "declarations6"],
    directory,
    env,
  );
  run(
    node,
    [tscFloor, "-p", ".", "--emitDeclarationOnly", "--outDir", "declarations57"],
    directory,
    env,
  );
  // A type that a declaration cannot name is elided to `any` without an error.
  for (const output of ["compiled", "declarations6", "declarations57"]) {
    for (const file of readdirSync(join(directory, output))) {
      if (!file.endsWith(".d.ts")) continue;
      const declarations = readFileSync(join(directory, output, file), "utf8");
      assert(!declarations.includes("/*elided*/"), output + "/" + file + " elides a type");
    }
  }
  for (const compiler of [tsc, tsc6, tscFloor]) {
    run(
      node,
      [compiler, "-p", ".", "--module", "ESNext", "--moduleResolution", "Bundler", "--noEmit"],
      directory,
      env,
    );
  }
  const executable = runtime === "node" ? node : "bun";
  const runtimeVersion = run(executable, ["--version"], directory, env);
  const response = JSON.parse(run(executable, ["compiled/boot-notification.js"], directory, env));
  assert.equal(response.status, "Accepted");
  assert.equal(response.interval, 60);
  const results = [...consumerScripts].map(([script, { expected }]) => {
    const file = script + ".mjs";
    const ran = spawnSync(executable, [file], {
      cwd: directory,
      env,
      encoding: "utf8",
      timeout: consumerScriptTimeoutMs,
    });
    assert(
      ran.error?.code !== "ETIMEDOUT",
      [file, "did not end within", consumerScriptTimeoutMs, "ms on", runtime].join(" "),
    );
    const cause = ran.error?.message ?? ran.signal ?? "exit code " + ran.status;
    assert.equal(ran.status, 0, file + " failed: " + cause + "\n" + ran.stderr);
    assert.equal(ran.stderr, "", file + " must print no warning");
    const result = JSON.parse(ran.stdout);
    assert.deepEqual(result, expected, file);
    return [script, result];
  });

  if (runtime === "node") {
    const tree = JSON.parse(run("npm", ["ls", "--all", "--json"], directory, env));
    assert.deepEqual(Object.keys(tree.dependencies), [name]);
    assert.deepEqual(tree.dependencies[name].dependencies ?? {}, {});
  } else {
    const rootModules = join(directory, "node_modules");
    assert.deepEqual(
      readdirSync(rootModules).filter((entry) => !entry.startsWith(".")),
      ["@open-ocpp-stack"],
    );
    assert.deepEqual(readdirSync(join(rootModules, "@open-ocpp-stack")), ["ocpp-ts"]);
    assert(
      !existsSync(join(installed, "node_modules")),
      "The SDK must have no nested dependencies",
    );
    console.log(run("bun", ["pm", "ls", "--all"], directory));
  }
  const websocket = exchangeOverWebSocket(directory, runtime, executable, env, wsArchive);
  console.log(
    JSON.stringify(
      {
        runtime,
        runtimeVersion,
        response,
        scripts: Object.fromEntries(results),
        websocket,
        dependencies: { [name]: manifest.version },
      },
      null,
      2,
    ),
  );
}

// An application that ships its bundle alone, as a container image does (#420).
const bundledApplication = `
import { createHash } from "node:crypto";
import { createValidator } from "@open-ocpp-stack/ocpp-ts/validation";
import { schemas as v16 } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import { schemas as v201 } from "@open-ocpp-stack/ocpp-ts/validation/v201";

const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const heartbeat = createValidator({ version: "1.6", schemas: v16 }).safeParse("Heartbeat", "response", {});
console.log(JSON.stringify([
  digest(v16),
  digest(v201),
  heartbeat.ok ? [] : heartbeat.error.diagnostics.map(({ missingProperty }) => missingProperty),
]));
`;
/**
 * Compiles into one file the texts of the schemas and of the notices, as an application
 * that serves them without `node_modules` does (#500), and digests them away from the
 * package. A schema must have the digest that the manifest records, not that of the file
 * beside it, which could change with the package. Three checks make the chain: the archive
 * audit (`audit-oca-sources.py`, in deep.yml) holds the manifest to the pinned archives of
 * the OCA, the consumers hold the packed files to the manifest, and this one the texts.
 */
function verifySchemaTexts(consumer, output) {
  // The manifest records neither itself nor the notices: those are the repository's.
  const expected = new Map([
    ...["provenance/NOTICE.md", "schemas/NOTICE.md", "schemas/manifest.json"].map((path) => [
      path,
      createHash("sha256")
        .update(readFileSync(join(sdk, path)))
        .digest("hex"),
    ]),
    ...manifestFiles("schemas").map(({ path, sha256 }) => [packedPath(path), sha256]),
  ]);
  const paths = [...expected.keys()];
  const source = join(consumer, "schema-texts.mjs");
  writeFileSync(
    source,
    [
      'import { createHash } from "node:crypto";',
      ...paths.map(
        (path, index) => `import t${index} from "${name}/${path}" with { type: "text" };`,
      ),
      `const texts = [${paths.map((_, index) => "t" + index).join(", ")}];`,
      'const digest = (text) => createHash("sha256").update(text).digest("hex");',
      "console.log(JSON.stringify(texts.map(digest)));",
    ].join("\n"),
  );
  const bundle = join(output, "schema-texts.js");
  run("bun", ["build", source, "--target=bun", "--outfile=" + bundle], consumer);
  const digests = JSON.parse(run("bun", [bundle], output));
  assert.deepEqual(digests, [...expected.values()], "A schema text is not the published one");
  console.log(JSON.stringify({ schemaTexts: digests.length }));
}

/** What a minified bundle keeps: the comment of each schema set it holds. */
const keptNotices = [
  "OCPP 1.6 JSON schemas, published by the Open Charge Alliance",
  "OCPP 2.0.1 JSON schemas, published by the Open Charge Alliance",
  "https://creativecommons.org/licenses/by-nd/4.0/",
  "schemas/NOTICE.md and provenance/NOTICE.md of the npm package @open-ocpp-stack/ocpp-ts",
];

/**
 * Bundles an application of `consumer` with each bundler, minified, and runs the bundle
 * away from the package: it holds schemas equal by value to those of the package, in
 * order, and their notices.
 */
async function verifyBundles(consumer, output) {
  const source = join(consumer, "bundled-application.mjs");
  writeFileSync(source, bundledApplication);
  mkdirSync(output);
  const expected = run(process.execPath, [source], consumer);
  assert.deepEqual(JSON.parse(expected)[2], ["currentTime"]);

  const rolldown = join(output, "rolldown.cjs");
  const bundle = await Rolldown.rolldown({ input: source, platform: "node" });
  await bundle.write({ file: rolldown, format: "cjs", minify: true });
  await bundle.close();
  const bun = join(output, "bun.cjs");
  run(
    "bun",
    ["build", source, "--target=node", "--format=cjs", "--minify", "--outfile=" + bun],
    consumer,
  );

  for (const file of [rolldown, bun]) {
    assert.equal(run(process.execPath, [file], output), expected, file);
    const text = readFileSync(file, "utf8");
    for (const notice of keptNotices) assert(text.includes(notice), file + " lost: " + notice);
  }
  console.log(JSON.stringify({ bundles: readdirSync(output), notices: keptNotices.length }));
}

checkBoundaries();
run(process.execPath, ["scripts/provenance.mjs", "--check"]);
run(process.execPath, [tsc, "-p", "packages/sdk/tsconfig.build.json"]);
const scratch = mkdtempSync(join(tmpdir(), "ocpp-m0-consumer-"));
try {
  const destination = process.env.OCPP_PACK_DIR ?? scratch;
  assert(isAbsolute(destination), "OCPP_PACK_DIR must be absolute");
  const [artifact] = JSON.parse(
    run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", scratch], sdk),
  );
  assert.equal(artifact.name, name);
  assert.equal(artifact.version, version);

  const packed = artifact.files.map(({ path }) => path);
  // Normative sources stay out of the package, whatever the manifests list.
  assert.deepEqual(
    packed.filter((path) => /\.(?:wsdl|xsd|pdf|zip|xml)$/i.test(path)),
    [],
    "Packed file is a normative source",
  );
  const fixed = [
    "LICENSE",
    "README.md",
    "package.json",
    ...provenance.map((path) => "provenance/" + path),
  ];
  const runtimeFiles = [
    ...entryPoints.values(),
    "compatibility/apply",
    "compatibility/path",
    "compatibility/profile",
    "compatibility/protected",
    "lab/capture",
    "lab/connect",
    "lab/connection",
    "lab/http",
    "lab/listen",
    "rpc/actions",
    "rpc/after-reply",
    "rpc/call-error",
    "rpc/compatibility",
    "rpc/endpoint",
    "rpc/endpoint-events",
    "rpc/engine",
    "rpc/event-stream",
    "rpc/events",
    "rpc/handlers",
    "rpc/handshake",
    "rpc/history",
    "rpc/identity-key",
    "rpc/in-flight",
    "rpc/inbound",
    "rpc/json-channel",
    "rpc/messages",
    "rpc/middleware",
    "rpc/observation",
    "rpc/operations",
    "rpc/orphans",
    "rpc/outbound",
    "rpc/ports",
    "rpc/same-json",
    "rpc/session",
    "rpc/unchecked-reply",
    "testing/faults",
    "testing/seeded-ids",
    "testing/virtual-time",
    "transports/http-body",
    "transports/memory-link",
    "transports/websocket/attempt",
    "transports/websocket/authorize",
    "transports/websocket/backoff",
    "transports/websocket/close",
    "transports/websocket/connect",
    "transports/websocket/connector",
    "transports/websocket/listen",
    "transports/websocket/open",
    "transports/websocket/ping-interval",
    "transports/websocket/security",
    "transports/websocket/states",
    "transports/websocket/adapters/bun-server",
    "transports/websocket/adapters/global-client",
    "transports/websocket/adapters/peer-certificate",
    "transports/websocket/adapters/ws-client",
    "transports/websocket/adapters/ws-server",
    "transports/websocket/adapters/ws-socket",
    "transports/websocket/core/basic-auth",
    "transports/websocket/core/bridge",
    "transports/websocket/core/client",
    "transports/websocket/core/identity",
    "transports/websocket/core/limits",
    "transports/websocket/core/server",
    "transports/websocket/core/socket",
    "transports/websocket/core/subprotocol",
    "wire/frames",
    "wire/decode",
    "wire/encode",
    "wire/inspect",
    "wire/parts",
    "wire/subprotocol",
    "model/deep-freeze",
    "model/draft",
    "model/feature-profiles",
    "model/generated/actions",
    "model/generated/bindings",
    "model/generated/feature-profiles",
    "model/generated/v12",
    "model/generated/v12-soap",
    "model/generated/v15",
    "model/generated/v15-soap",
    "model/generated/v16",
    "model/generated/v16-soap",
    "model/generated/v201",
    "model/generated/v21",
    "json-schema/index",
    "json-schema/compile",
    "json-schema/formats",
    "validation/authorization",
    "validation/codes",
    "validation/divergences",
    "validation/extensions",
    "validation/schemas",
    "validation/generated/v12",
    "validation/generated/v15",
    "validation/generated/v16",
    "validation/generated/v201",
    "validation/generated/v21",
  ];
  const packedSchemas = ["schemas", "derived-schemas"].flatMap((directory) => [
    directory + "/manifest.json",
    directory + "/NOTICE.md",
    ...manifestFiles(directory).map(({ path }) => packedPath(path)),
  ]);
  const expectedFiles = [
    ...fixed,
    ...packedSchemas,
    ...runtimeFiles.flatMap((path) => ["dist/" + path + ".d.ts", "dist/" + path + ".js"]),
  ];
  assert.deepEqual([...packed].sort(), expectedFiles.sort(), "Packed file allowlist changed");
  assert.deepEqual(readFileSync(join(sdk, "LICENSE")), readFileSync(join(root, "LICENSE")));
  const archive = join(scratch, artifact.filename);
  const { messages, pkg } = await publint({
    pack: { tarball: new Uint8Array(readFileSync(archive)).buffer },
  });
  assert.deepEqual(
    messages.map((message) => formatMessage(message, pkg)),
    [],
    "publint diagnostics",
  );
  // The notices are texts: they have no types to resolve.
  const notices = exportedFiles.filter((path) => path.endsWith(".md"));
  const texts = ["--exclude-entrypoints", ...notices];
  console.log(run("bun", ["run", "--silent", "package:types", archive, ...texts]));
  console.log(
    JSON.stringify(
      {
        artifact: artifact.filename,
        compressedBytes: artifact.size,
        unpackedBytes: artifact.unpackedSize,
        integrity: artifact.integrity,
        files: packed,
      },
      null,
      2,
    ),
  );
  const wsArchive = packWs(scratch);
  verifyConsumer(join(scratch, "node-consumer"), archive, "node", process.execPath, wsArchive);
  verifyTypeTests(join(scratch, "node-consumer"));
  await verifyBundles(join(scratch, "node-consumer"), join(scratch, "bundles"));
  verifySchemaTexts(join(scratch, "node-consumer"), join(scratch, "bundles"));
  for (const version of process.argv.slice(2)) {
    assert.match(version, /^\d+\.\d+\.\d+$/, "Expected an exact Node.js version");
    const node = join(run("mise", ["where", "node@" + version]), "bin", "node");
    assert.equal(run(node, ["--version"]), "v" + version);
    const consumer = join(scratch, "node-" + version + "-consumer");
    verifyConsumer(consumer, archive, "node", node, wsArchive);
  }
  verifyConsumer(join(scratch, "bun-consumer"), archive, "bun");
  if (destination !== scratch) {
    mkdirSync(destination, { recursive: true });
    copyFileSync(archive, join(destination, artifact.filename));
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
// The opt-in packages, beside the JSON-only consumers checked above.
console.log(run(process.execPath, ["scripts/verify-soap-package.mjs"]));
console.log(run(process.execPath, ["scripts/verify-trace-package.mjs"]));
