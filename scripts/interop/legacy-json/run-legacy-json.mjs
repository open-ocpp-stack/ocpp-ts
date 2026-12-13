// Runs the SDK's station on OCPP 1.2J and 1.5J against SteVe (#90) and writes
// the normalised evidence of each cell.
//
//   bun run build
//   docker compose -f scripts/interop/soap/steve/compose.yaml up --detach --wait
//   node scripts/interop/legacy-json/run-legacy-json.mjs NEW_OUTPUT_DIRECTORY [--write-evidence]
//
// SteVe is the SOAP harness's, at the same digest (scripts/interop/soap/steve/
// compose.yaml): SteVe 3.15.0 declares OCPP 1.2J, 1.5J and 1.6J. It is a CSMS
// only, so the SDK is the station of every cell. Each cell negotiates its
// subprotocol, then runs every action of its version in both directions: the
// station's CALLs over the WebSocket, and SteVe's, which the harness asks for
// through SteVe's REST API (/api/v1/operations), which waits for the station's
// answer and reports how SteVe read it.
//
// The SDK is strict: the derived schemas, `specificationDivergences: "block"`
// and no compatibility profile (#174 owns those). What SteVe does differently
// is recorded, never corrected: a cell's expectation is the exact outcome of
// each exchange, divergences included, so that a change on either side fails
// the comparison with docs/interop/evidence/legacy-json/. The divergences are
// listed in docs/interop/legacy-json.md, with the decision each one waits for.
//
// The harness prepares SteVe through its database (docker compose exec): it
// registers the stations, SteVe registering an unknown one only when
// AUTO_REGISTER_UNKNOWN_STATIONS is set, and gives the admin account its
// password as its API password, SteVe's WebAPI being off until
// `web_user.api_password` is set. A failure there, or of the REST API itself,
// is a harness failure, never evidence. Exits 1 when a cell failed, 2 on a
// usage error.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const committedEvidence = join(root, "docs", "interop", "evidence", "legacy-json");
const steveCompose = join(root, "scripts", "interop", "soap", "steve", "compose.yaml");
/** The docker command that reaches SteVe's database: compose exec, or LEGACY_JSON_DB_CONTAINER to exec into a container of that name. */
const dbCommand = () =>
  process.env.LEGACY_JSON_DB_CONTAINER
    ? ["exec", process.env.LEGACY_JSON_DB_CONTAINER]
    : ["compose", "-f", steveCompose, "exec", "-T", "steve-db"];
const usage =
  "Usage: node scripts/interop/legacy-json/run-legacy-json.mjs NEW_OUTPUT_DIRECTORY [--write-evidence]";

/** SteVe as compose.yaml publishes it: the fixture account of its environment. */
const STEVE = "http://127.0.0.1:8180/steve";
const STEVE_WS = "ws://127.0.0.1:8180/steve/websocket/CentralSystemService";
const ADMIN = { user: "admin", password: "1234" };

/** The tags of the fixture: one per use, so that no rule of SteVe's on a tag in use interferes. */
export const TAGS = Object.freeze({
  station: "OCPP-TS-TAG-1",
  remote: "OCPP-TS-TAG-2",
  reserve: "OCPP-TS-TAG-3",
});

const sdk = (path) => import(join(root, "packages", "sdk", "dist", path));

/** How long a cell waits for a CALL SteVe sends of itself. */
const UNSOLICITED_MS = 10_000;
/** How long a cell may last before it is a failure. */
const CELL_MS = 120_000;

/** A failure of the harness or of SteVe's setup, not of the OCPP exchange. */
export class HarnessError extends Error {}

/** `{ out, writeEvidence }`, or a TypeError on misuse. */
export function parseArguments(argv) {
  const positional = [];
  let writeEvidence = false;
  for (const argument of argv) {
    if (argument === "--write-evidence") writeEvidence = true;
    else if (argument.startsWith("--")) throw new TypeError(usage);
    else positional.push(argument);
  }
  if (positional.length !== 1) throw new TypeError(usage);
  return { out: positional[0], writeEvidence };
}

/** The ids SteVe numbers from its database, which a reused database moves. */
const NUMBERED = new Set(["reservationId", "taskId", "transactionId"]);

/**
 * The evidence of a cell without what changes from run to run: message ids,
 * times and the ids SteVe numbers. Keys are sorted, so that two runs compare
 * byte for byte.
 */
export function normalise(value, key) {
  if (Array.isArray(value)) return value.map((item) => normalise(item));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((name) => [name, normalise(value[name], name)]),
    );
  }
  if (typeof value === "number" && NUMBERED.has(key)) return "<id>";
  if (typeof value !== "string") return value;
  return value
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)/g, "<time>");
}

/**
 * A frame as the wire carried it, parsed, with its message id replaced: the
 * evidence keeps the frames' content, normalised as the rest. A frame that is
 * not JSON is kept as text.
 */
export function frameOf(direction, text) {
  let frame;
  try {
    frame = JSON.parse(text);
  } catch {
    return { direction, text };
  }
  if (Array.isArray(frame) && typeof frame[1] === "string") frame[1] = "<id>";
  return { direction, frame };
}

/**
 * The client adapter `client`, recording every text frame each socket sends
 * and receives into `wire`, in order. Nothing else of the socket changes.
 */
export function recorded(client, wire) {
  return {
    ...(client.capabilities !== undefined && { capabilities: client.capabilities }),
    open(url, protocols, limits, done, options) {
      return client.open(
        url,
        protocols,
        limits,
        (outcome) => {
          if (outcome.kind !== "open") return done(outcome);
          const socket = outcome.socket;
          const wrapped = Object.create(socket, {
            send: {
              value: (text) => {
                wire.push(frameOf("sent", text));
                return socket.send(text);
              },
            },
            listen: {
              value: (listener) =>
                socket.listen({
                  ...listener,
                  text: (data) => {
                    wire.push(frameOf("received", data));
                    listener.text(data);
                  },
                }),
            },
          });
          if (typeof socket.sendWithCompletion === "function") {
            Object.defineProperty(wrapped, "sendWithCompletion", {
              value: (text, completed) => {
                wire.push(frameOf("sent", text));
                return socket.sendWithCompletion(text, completed);
              },
            });
          }
          done({ ...outcome, socket: wrapped });
        },
        options,
      );
    },
  };
}

/** Runs SQL in SteVe's database. */
function sql(statement) {
  const run = spawnSync(
    "docker",
    [...dbCommand(), "mariadb", "-usteve", "-pchangeme", "stevedb", "-e", statement],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  if (run.status !== 0) throw new HarnessError(`SteVe's database refused: ${statement}`);
}

const authorization = `Basic ${Buffer.from(`${ADMIN.user}:${ADMIN.password}`).toString("base64")}`;

/** A call of SteVe's REST API: its status and its JSON body. */
async function rest(path, body) {
  let response;
  try {
    response = await fetch(`${STEVE}/api/v1/${path}`, {
      method: "POST",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw new HarnessError(`SteVe's REST API did not answer ${path}: ${error.message}`);
  }
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new HarnessError(`SteVe's REST API answered ${path} with no JSON: ${text.slice(0, 200)}`);
  }
  return { status: response.status, json };
}

/**
 * Prepares SteVe once: the stations of the cells, the API password, the tags.
 * A tag that exists already (a reused database) is no failure; any other answer is.
 */
async function prepare(identities) {
  const values = identities.map((identity) => `('${identity}')`).join(", ");
  sql(`INSERT IGNORE INTO charge_box (charge_box_id) VALUES ${values}`);
  sql(`UPDATE web_user SET api_password = password WHERE username = '${ADMIN.user}'`);
  for (const idTag of Object.values(TAGS)) {
    const { status, json } = await rest("ocppTags", { idTag });
    const exists = status === 422 && /exists already/.test(json.message ?? "");
    if (status !== 201 && status !== 200 && !exists) {
      throw new HarnessError(`SteVe refused the tag ${idTag}: ${status} ${JSON.stringify(json)}`);
    }
  }
}

/**
 * How SteVe read the station's answer to its CALL, from what its REST API
 * returned: the one station's success, CALLERROR or exception, or SteVe's
 * refusal to send the CALL at all (a 4xx or 5xx).
 */
export function steveOutcome({ status, json }) {
  if (status !== 200) return { rest: status, message: json.message };
  if (json.taskFinished !== true) return { rest: status, outcome: "unfinished" };
  const [success] = json.successResponses ?? [];
  if (success !== undefined)
    return { rest: status, outcome: "success", response: success.response };
  const [error] = json.errorResponses ?? [];
  if (error !== undefined) {
    return { rest: status, outcome: "call-error", errorCode: error.errorCode };
  }
  const [exception] = json.exceptions ?? [];
  if (exception !== undefined) {
    return { rest: status, outcome: "exception", message: exception.exceptionMessage };
  }
  return { rest: status, outcome: "none" };
}

/** The outcome of one of the SDK's CALLs, as the evidence keeps it. */
export function sdkOutcome(action, result) {
  if (result.ok) return { action, ok: true, response: result.value };
  const { kind, code, failure } = result.error;
  return {
    action,
    ok: false,
    kind,
    ...(code !== undefined && { code }),
    ...(failure?.code !== undefined && { validation: failure.code }),
  };
}

const now = () => new Date().toISOString();
const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();

/** A step of a station CALL: `payload` is a function of what the cell knows by then. */
const station = (action, payload) => ({ initiator: "station", action, payload });
/** A step of a CALL of SteVe's, asked of its REST API with `body`. */
const steve = (action, body, variant) => ({
  initiator: "steve",
  action,
  body,
  ...(variant !== undefined && { variant }),
});

/**
 * A CALL SteVe sends of itself, which the cell waits for before its next step,
 * so that the wire's order is the same on every run.
 */
const unsolicited = (action, variant) => ({
  initiator: "steve",
  action,
  variant,
  unsolicited: true,
});

/**
 * The exchanges of a cell of `version`, in the order they run: every station →
 * CSMS action of the version, then every CSMS → station action SteVe 3.15.0
 * offers for it, Reset last. RemoteStopTransaction runs while the transaction
 * is open, SteVe refusing it otherwise before any CALL.
 */
export function plan(version) {
  const v15 = version === "1.5";
  const steps = [
    // From 1.5, SteVe sends GetConfiguration with no key as soon as a JSON
    // station connects (ChargePointConfigUpdater), and again once a
    // ChangeConfiguration was Accepted (ChargePointServiceClient).
    ...(v15 ? [unsolicited("GetConfiguration", "on connection")] : []),
    station("BootNotification", () => ({
      chargePointVendor: "ocpp-ts",
      chargePointModel: "interop",
    })),
    station("Heartbeat", () => ({})),
    station("Authorize", () => ({ idTag: TAGS.station })),
    station("StatusNotification", () => ({
      connectorId: 1,
      status: "Available",
      errorCode: "NoError",
      ...(v15 && { timestamp: now() }),
    })),
    station("StartTransaction", () => ({
      connectorId: 1,
      idTag: TAGS.station,
      timestamp: now(),
      meterStart: 0,
    })),
    // 1.2: a sample is a timestamp and an integer; 1.5: a timestamp and its
    // values, under the key `value` of the WSDL.
    station("MeterValues", (known) =>
      v15
        ? {
            connectorId: 1,
            transactionId: known.transactionId,
            values: [
              {
                timestamp: now(),
                value: [{ value: "10", unit: "Wh", measurand: "Energy.Active.Import.Register" }],
              },
            ],
          }
        : { connectorId: 1, values: [{ timestamp: now(), value: 10 }] },
    ),
    steve("RemoteStopTransaction", (known) => ({ transactionId: known.transactionId })),
    station("StopTransaction", (known) => ({
      transactionId: known.transactionId,
      idTag: TAGS.station,
      timestamp: now(),
      meterStop: 20,
    })),
    station("DiagnosticsStatusNotification", () => ({ status: "Uploaded" })),
    station("FirmwareStatusNotification", () => ({ status: "Installed" })),
    ...(v15
      ? [
          station("DataTransfer", () => ({
            vendorId: "ocpp-ts",
            messageId: "interop",
            data: "ping",
          })),
        ]
      : []),
    steve("ChangeAvailability", () => ({ connectorId: 1, availType: "Inoperative" })),
    steve("ChangeConfiguration", () => ({
      keyType: "PREDEFINED",
      confKey: "HeartbeatInterval",
      value: "300",
    })),
    ...(v15 ? [unsolicited("GetConfiguration", "after ChangeConfiguration")] : []),
    steve("ClearCache", () => ({})),
    steve("GetDiagnostics", () => ({ location: "ftp://diagnostics.example/upload" })),
    // SteVe sends the connectorId it is given, as the WSDLs have it: once
    // without one, once with one, which 1.2 §6.22 does not have.
    steve("RemoteStartTransaction", () => ({ idTag: TAGS.remote }), "without connectorId"),
    steve(
      "RemoteStartTransaction",
      () => ({ connectorId: 2, idTag: TAGS.remote }),
      "with connectorId",
    ),
    steve("UnlockConnector", () => ({ connectorId: 1 })),
    steve("UpdateFirmware", () => ({
      location: "ftp://firmware.example/fw.bin",
      retrieveDateTime: inAnHour(),
    })),
  ];
  if (v15) {
    steps.push(
      steve("ReserveNow", () => ({ connectorId: 1, idTag: TAGS.reserve, expiry: inAnHour() })),
      steve("CancelReservation", (known) => ({ reservationId: known.reservationId })),
      steve("DataTransfer", () => ({ vendorId: "ocpp-ts", messageId: "interop", data: "ping" })),
      steve("GetConfiguration", () => ({ confKeyList: ["HeartbeatInterval"] })),
      steve("GetLocalListVersion", () => ({})),
      steve("SendLocalList", () => ({
        listVersion: 1,
        updateType: "Full",
        addUpdateList: [TAGS.station],
      })),
    );
  }
  steps.push(steve("Reset", () => ({ resetType: "Soft" })));
  return steps;
}

/** What the station answers each CALL of SteVe's: an accepting answer of `version`. */
export function stationAnswers(version) {
  const answers = {
    ChangeAvailability: { status: "Accepted" },
    ChangeConfiguration: { status: "Accepted" },
    ClearCache: { status: "Accepted" },
    GetDiagnostics: { fileName: "diagnostics.log" },
    RemoteStartTransaction: { status: "Accepted" },
    RemoteStopTransaction: { status: "Accepted" },
    Reset: { status: "Accepted" },
    UnlockConnector: { status: "Accepted" },
    UpdateFirmware: {},
  };
  if (version === "1.2") return answers;
  return {
    ...answers,
    CancelReservation: { status: "Accepted" },
    DataTransfer: { status: "Accepted", data: "pong" },
    GetConfiguration: {
      configurationKey: [{ key: "HeartbeatInterval", readonly: false, value: "300" }],
    },
    GetLocalListVersion: { listVersion: 1 },
    ReserveNow: { status: "Accepted" },
    SendLocalList: { status: "Accepted" },
  };
}

/**
 * A cell: the SDK's station of `version` connects to SteVe as `identity`,
 * offering that version only, and runs the steps of `plan(version)`.
 */
async function legacyCell(version, identity) {
  const { createStation, defineOffer, onCall, onEvent, call } = await sdk("rpc/index.js");
  const { connectWebSocket, close, globalClient } = await sdk("transports/websocket/index.js");
  const { schemas } = await sdk(`validation/v${version.replace(".", "")}.js`);
  const offer = defineOffer({
    version,
    binding: "json",
    schemas,
    specificationDivergences: "block",
  });
  const endpoint = createStation({ offers: [offer] });
  // Every event that says the SDK refused something of SteVe's, or failed.
  const refusals = [];
  for (const type of [
    "invalid-payload",
    "invalid-response",
    "handler-error",
    "late-response",
    "receive-error",
    "refused-frame",
    "compatibility",
  ]) {
    onEvent(endpoint, type, ({ type: seen, action, messageType }) => {
      refusals.push({ type: seen, ...(action && { action }), ...(messageType && { messageType }) });
    });
  }
  const wire = [];
  const connected = await connectWebSocket(endpoint, {
    url: STEVE_WS,
    identity,
    client: recorded(globalClient(), wire),
  });
  if (!connected.ok)
    return { connect: connected.error, exchanges: [], received: [], refusals, wire };
  const connection = connected.value;
  try {
    const { session } = connection;
    const known = {};
    const received = [];
    const waiting = [];
    for (const [action, answer] of Object.entries(stationAnswers(version))) {
      onCall(session, action, (request) => {
        received.push({ action, request });
        if (action === "ReserveNow") known.reservationId = request.reservationId;
        for (const waiter of waiting.splice(0)) waiter();
        return answer;
      });
    }
    /** The index of the first CALL of `action` handled from `from`, or -1. */
    const indexOf = (action, from) =>
      received.findIndex((entry, index) => index >= from && entry.action === action);
    /** Waits until the station handled a CALL of `action` from `from`: its index, or -1 after `ms`. */
    const handled = (action, from, ms) =>
      new Promise((resolve) => {
        const timer = setTimeout(() => resolve(indexOf(action, from)), ms);
        timer.unref();
        const check = () => {
          const index = indexOf(action, from);
          if (index < 0) return void waiting.push(check);
          clearTimeout(timer);
          resolve(index);
        };
        check();
      });
    // How far the steps have accounted for the CALLs the station handled.
    let cursor = 0;
    const exchanges = [];
    for (const step of plan(version)) {
      if (step.unsolicited) {
        const index = await handled(step.action, cursor, UNSOLICITED_MS);
        if (index >= 0) cursor = index + 1;
        exchanges.push({
          initiator: "steve",
          action: step.action,
          variant: step.variant,
          outcome: index >= 0 ? "received" : "none",
          ...(index >= 0 && { request: received[index].request }),
        });
      } else if (step.initiator === "station") {
        const result = await call(session, step.action, step.payload(known));
        if (step.action === "StartTransaction" && result.ok) {
          known.transactionId = result.value.transactionId;
        }
        exchanges.push({ initiator: "station", ...sdkOutcome(step.action, result) });
      } else {
        const answered = await rest(`operations/${step.action}`, {
          chargeBoxIdList: [identity],
          ...step.body(known),
        });
        // The station handled it before it answered, if it handled it at all.
        const index = indexOf(step.action, cursor);
        if (index >= 0) cursor = index + 1;
        exchanges.push({
          initiator: "steve",
          action: step.action,
          ...(step.variant !== undefined && { variant: step.variant }),
          ...steveOutcome(answered),
        });
      }
    }
    return {
      subprotocol: `ocpp${session.version}`,
      exchanges,
      received: received.map(({ action }) => action),
      refusals,
      wire,
    };
  } finally {
    await close(connection);
  }
}

/** A problem unless `actual` is `expected`, compared as JSON. */
function same(what, actual, expected) {
  const a = JSON.stringify(normalise(actual));
  const e = JSON.stringify(normalise(expected));
  return a === e ? [] : [`${what} was ${a}, not ${e}`];
}

/**
 * The divergences each cell must show, by exchange (`action`, or
 * `action variant`), each as the part of the outcome that pins it. Any other
 * exchange must succeed. docs/interop/legacy-json.md lists them.
 */
export const DIVERGENCES = Object.freeze({
  1.2: {
    // 1.2 §6.22 has no connectorId, the 1.2 WSDL has one, and SteVe sends the
    // one it is given: the station refuses it at "block" (rule
    // 1.2-remote-start-transaction-connector-id).
    "RemoteStartTransaction with connectorId": {
      outcome: "call-error",
      errorCode: "FormationViolation",
    },
    // SteVe 3.15.0 reads a 1.2 or 1.5 UnlockConnector answer with the 1.6
    // statuses, which have no Accepted: it reports an exception, although the
    // station answered the CALL (UnlockConnectorTask).
    UnlockConnector: { outcome: "exception", message: "Accepted" },
  },
  1.5: {
    // SteVe 3.15.0's 1.5 deserializer of MeterValues `values` throws (a
    // ClassCastException under Jackson 3) whatever it holds, an empty array
    // included: SteVe answers this CALLERROR.
    MeterValues: { ok: false, kind: "remote", code: "PropertyConstraintViolation" },
    UnlockConnector: { outcome: "exception", message: "Accepted" },
  },
});

/** The name of an exchange in DIVERGENCES and in the problems. */
const nameOf = ({ action, variant }) => (variant === undefined ? action : `${action} ${variant}`);

/** What a cell of `version` must show, divergences included. */
export function expectation(version) {
  return (result) => {
    if (result.connect !== undefined) {
      return [`the station did not connect: ${JSON.stringify(result.connect)}`];
    }
    const problems = same("the subprotocol", result.subprotocol, `ocpp${version}`);
    const steps = plan(version);
    problems.push(...same("the exchanges", result.exchanges.map(nameOf), steps.map(nameOf)));
    const divergences = DIVERGENCES[version];
    const step = (exchange) => steps.find((candidate) => nameOf(candidate) === nameOf(exchange));
    for (const exchange of result.exchanges) {
      const name = nameOf(exchange);
      const divergence = divergences[name];
      if (divergence !== undefined) {
        const seen = Object.fromEntries(Object.keys(divergence).map((key) => [key, exchange[key]]));
        problems.push(...same(name, seen, divergence));
      } else if (step(exchange)?.unsolicited) {
        if (exchange.outcome !== "received") problems.push(`${name} did not come`);
      } else if (exchange.initiator === "station" ? !exchange.ok : exchange.outcome !== "success") {
        problems.push(`${name} failed: ${JSON.stringify(exchange)}`);
      }
    }
    const boot = result.exchanges.find(({ action }) => action === "BootNotification");
    if (boot?.ok && boot.response.status !== "Accepted") {
      problems.push(`the boot was ${boot.response.status}`);
    }
    // Every CALL of SteVe's that the station accepted reached its handler, in
    // order, and no other.
    const handled = result.exchanges
      .filter(
        (exchange) =>
          exchange.initiator === "steve" && divergences[nameOf(exchange)]?.errorCode === undefined,
      )
      .map(({ action }) => action);
    problems.push(...same("the CALLs the station handled", result.received, handled));
    // The station refused nothing but what DIVERGENCES names.
    const refused = Object.entries(divergences)
      .filter(([, divergence]) => divergence.errorCode === "FormationViolation")
      .map(([name]) => ({ type: "invalid-payload", action: name.split(" ")[0], messageType: 2 }));
    problems.push(...same("the SDK's refusals", result.refusals, refused));
    return problems;
  };
}

export const cells = [
  {
    id: "J-steve-12",
    peer: "steve-3.15.0",
    version: "1.2",
    identity: "OCPP-TS-J12",
    expect: expectation("1.2"),
  },
  {
    id: "J-steve-15",
    peer: "steve-3.15.0",
    version: "1.5",
    identity: "OCPP-TS-J15",
    expect: expectation("1.5"),
  },
];

const within = (promise, ms, what) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${what} took more than ${ms} ms`)), ms).unref(),
    ),
  ]);

async function main(argv) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (existsSync(options.out)) {
    console.error(`${options.out} already exists`);
    return 2;
  }
  const evidence = join(options.out, "evidence");
  mkdirSync(evidence, { recursive: true });
  try {
    await prepare(cells.map(({ identity }) => identity));
  } catch (error) {
    console.error(`harness failure while preparing SteVe: ${error.message}`);
    return 1;
  }
  let failed = false;
  for (const cell of cells) {
    try {
      const result = await within(legacyCell(cell.version, cell.identity), CELL_MS, cell.id);
      const record = normalise({
        cell: { id: cell.id, peer: cell.peer, sdkRole: "station", version: cell.version },
        ...result,
      });
      writeFileSync(join(evidence, `${cell.id}.json`), `${JSON.stringify(record, null, 2)}\n`);
      const problems = cell.expect(result);
      if (problems.length > 0) throw new Error(problems.join("; "));
      console.log(`${cell.id}: recorded`);
    } catch (error) {
      failed = true;
      const kind = error instanceof HarnessError ? "harness failure" : "failed";
      console.error(`${cell.id}: ${kind}: ${error.message}`);
    }
  }
  if (options.writeEvidence && !failed) {
    mkdirSync(committedEvidence, { recursive: true });
    for (const cell of cells) {
      writeFileSync(
        join(committedEvidence, `${cell.id}.json`),
        readFileSync(join(evidence, `${cell.id}.json`)),
      );
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
  process.exit();
}
