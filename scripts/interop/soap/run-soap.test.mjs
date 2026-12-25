// The pure parts of the SOAP interop harness: its command line, the
// normalisation that makes two runs compare byte for byte, and the reading of
// a Fault, the contract of the Java peers' events and what each cell requires.
import { describe, expect, it } from "vite-plus/test";
import { readFileSync } from "node:fs";
import {
  CALLBACK_CONFIGURATION,
  STATION_ACTIONS,
  STEVE_FAULT_EXCEPTION,
  cells,
  createScope,
  exchangeOf,
  faultOf,
  faultOf12,
  cxfCsms,
  installDrift,
  isPeerEvent,
  isUnknownStationRefusal,
  normalise,
  ocaCsms,
  ocaStation,
  parseArguments,
  simulator12,
  simulator15,
  simulator16,
  steveAccepted,
  steveAccepted12,
  steveAccepted15,
  steveCallback,
  steveCallback12,
  steveCallback15,
  steveUnknown,
  steveUnknownCxf,
} from "./run-soap.mjs";

describe("installDrift", () => {
  // A bun.lock in its own spelling: JSONC with trailing commas.
  const lock = (dependencies, packages) =>
    JSON.stringify(
      { lockfileVersion: 1, workspaces: { "": { name: "root", dependencies } }, packages },
      null,
      2,
    ).replace(/\n(\s*)([}\]])/g, ",\n$1$2");
  const installed = (versions) => (path) => versions[path];

  it("is empty when every package a workspace reaches is installed at its version", () => {
    const text = lock(
      { a: "1", "@s/b": "2" },
      {
        a: ["a@1.0.0", "", { dependencies: { c: "3" } }, "sha"],
        "@s/b": ["@s/b@2.0.0", "", {}, "sha"],
        "a/c": ["c@3.0.0", "", {}, "sha"],
        c: ["c@4.0.0", "", {}, "sha"],
      },
    );
    expect(
      installDrift(
        text,
        installed({
          "node_modules/a/package.json": "1.0.0",
          "node_modules/@s/b/package.json": "2.0.0",
          "node_modules/a/node_modules/c/package.json": "3.0.0",
        }),
      ),
    ).toEqual([]);
  });

  it("names a package at another version, and one missing, nested or scoped", () => {
    const text = lock(
      { a: "1" },
      {
        a: ["a@1.0.0", "", { dependencies: { "@s/c": "3" } }, "sha"],
        "a/@s/c": ["@s/c@3.0.0", "", {}, "sha"],
      },
    );
    expect(installDrift(text, installed({ "node_modules/a/package.json": "1.0.1" }))).toEqual([
      "a 1.0.1, locked 1.0.0",
      "a/@s/c missing",
    ]);
  });

  it("finds a dependency at the nearest nesting that has it", () => {
    const text = lock(
      { a: "1" },
      {
        a: ["a@1.0.0", "", { dependencies: { b: "1" } }, "sha"],
        "a/b": ["b@1.0.0", "", { dependencies: { c: "2" } }, "sha"],
        "a/c": ["c@2.0.0", "", {}, "sha"],
        c: ["c@1.0.0", "", {}, "sha"],
      },
    );
    expect(
      installDrift(
        text,
        installed({
          "node_modules/a/package.json": "1.0.0",
          "node_modules/a/node_modules/b/package.json": "1.0.0",
        }),
      ),
    ).toEqual(["a/c missing"]);
  });

  it("passes over the trace viewer and what only it reaches, bundled packages and another platform's", () => {
    const text = lock(
      {
        core: "workspace:*",
        "@open-ocpp-trace/viewer": "0.1.0",
        w: "1",
        "darwin-only": "1",
        "arm-only": "1",
      },
      {
        core: ["core@workspace:packages/core"],
        "@open-ocpp-trace/viewer": [
          "@open-ocpp-trace/viewer@0.1.0",
          "",
          { dependencies: { virtual: "3" } },
          "sha",
        ],
        virtual: ["virtual@3.0.0", "", {}, "sha"],
        w: ["w@1.0.0", "", { dependencies: { x: "1" } }, "sha"],
        "w/x": ["x@1.0.0", "", { bundled: true }, "sha"],
        "darwin-only": ["darwin-only@1.0.0", "", { os: "darwin" }, "sha"],
        "arm-only": ["arm-only@1.0.0", "", { cpu: "arm64" }, "sha"],
      },
    );
    expect(
      installDrift(
        text,
        installed({
          "node_modules/w/package.json": "1.0.0",
          "node_modules/w/node_modules/x/package.json": "0.9.0",
        }),
      ),
    ).toEqual([]);
  });

  it("still reads a gated package installed here", () => {
    const text = lock(
      { "linux-only": "1" },
      { "linux-only": ["linux-only@1.0.0", "", { os: "linux" }, "sha"] },
    );
    expect(
      installDrift(text, installed({ "node_modules/linux-only/package.json": "0.9.0" })),
    ).toEqual(["linux-only 0.9.0, locked 1.0.0"]);
  });
});

describe("parseArguments", () => {
  it("takes one output directory, --write-evidence and one --peer", () => {
    expect(parseArguments(["out"])).toEqual({ out: "out", writeEvidence: false, peer: "java" });
    expect(parseArguments(["--write-evidence", "out", "--peer", "steve"])).toEqual({
      out: "out",
      writeEvidence: true,
      peer: "steve",
    });
    expect(parseArguments(["out", "--peer", "cxf", "--wsdl-dir", "w"])).toEqual({
      out: "out",
      writeEvidence: false,
      peer: "cxf",
      wsdlDir: "w",
    });
  });

  it.each([
    [[]],
    [["a", "b"]],
    [["out", "--peer"]],
    [["out", "--peer", "other"]],
    [["out", "--peer", "java", "--peer", "java"]],
    [["out", "--other"]],
    [["out", "--peer", "cxf", "--wsdl-dir"]],
    [["out", "--peer", "cxf", "--wsdl-dir", "--write-evidence"]],
    [["out", "--peer", "cxf", "--wsdl-dir", "a", "--wsdl-dir", "b"]],
    // The WSDLs are the CXF station's alone.
    [["out", "--wsdl-dir", "w"]],
    [["out", "--peer", "steve", "--wsdl-dir", "w"]],
  ])("refuses %j", (argv) => {
    expect(() => parseArguments(argv)).toThrow(TypeError);
  });

  it("takes --simulator-dir with the simulator peer, and only with it", () => {
    expect(parseArguments(["out", "--peer", "simulator", "--simulator-dir", "s"])).toEqual({
      out: "out",
      writeEvidence: false,
      peer: "simulator",
      simulatorDir: "s",
    });
    for (const argv of [
      ["out", "--peer", "simulator"],
      ["out", "--simulator-dir", "s"],
      ["out", "--peer", "steve", "--simulator-dir", "s"],
      ["out", "--peer", "simulator", "--simulator-dir"],
      ["out", "--peer", "simulator", "--simulator-dir", "--write-evidence"],
      ["out", "--peer", "simulator", "--simulator-dir", "s", "--simulator-dir", "t"],
    ]) {
      expect(() => parseArguments(argv)).toThrow(TypeError);
    }
  });
});

describe("normalise", () => {
  it("drops ports, ids and times, and sorts keys", () => {
    expect(
      JSON.stringify(
        normalise({
          h: "http://host.docker.internal:39001/",
          z: "http://127.0.0.1:41234/",
          a: ["urn:uuid:3F1C1E7E-0000-4000-8000-000000000001", "2026-12-13T01:02:03.456Z", 3],
        }),
      ),
    ).toBe(
      '{"a":["urn:uuid:<uuid>","<time>",3],"h":"http://host.docker.internal:<port>/","z":"http://127.0.0.1:<port>/"}',
    );
  });
});

describe("faultOf", () => {
  it("reads the code and the first subcode of a Fault, and nothing of another body", () => {
    const fault =
      '<s:Fault><s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value xmlns:f0="x">f0:ActionNotSupported</s:Value></s:Subcode></s:Code></s:Fault>';
    expect(faultOf(fault)).toEqual({ code: "Sender", subcode: "ActionNotSupported" });
    expect(faultOf("<s:Code><s:Value>s:Receiver</s:Value></s:Code>")).toEqual({ code: "Receiver" });
    expect(faultOf("<s:Body/>")).toBeUndefined();
  });
});

describe("cells", () => {
  it("have unique ids, each of a known peer", () => {
    expect(new Set(cells.map((cell) => cell.id)).size).toBe(cells.length);
    expect(cells.every((cell) => ["java", "steve", "cxf", "simulator"].includes(cell.of))).toBe(
      true,
    );
  });
  it("each have the expectation of their own", () => {
    const expected = {
      "S-oca-16": ocaStation,
      "C-oca-16": ocaCsms,
      "S-steve-16": steveAccepted,
      "S-steve-12": steveAccepted12,
      "S-steve-15": steveAccepted15,
      "S-steve-16-callback": steveCallback,
      "S-steve-15-callback": steveCallback15,
      "S-steve-12-callback": steveCallback12,
      "S-steve-16-unknown": steveUnknown,
      "S-steve-16-unknown-cxf": steveUnknownCxf,
      "C-sim-16": simulator16,
      "C-sim-15": simulator15,
      "C-sim-12": simulator12,
      "C-cxf-16": cxfCsms,
    };
    expect(Object.fromEntries(cells.map((cell) => [cell.id, cell.expect]))).toEqual(expected);
  });
});

/**
 * The events the Java sources emit, read from Events.emit(...) calls: a string
 * literal stays itself, any other argument becomes "x".
 */
function emittedBy(file) {
  const source = readFileSync(new URL(`${file}`, import.meta.url), "utf8");
  return [...source.matchAll(/Events\.emit\(([^;]*?)\);/gs)].map(([, list]) => {
    const parts = list.split(",").map((part) => part.trim());
    const literal = (part) => (/^"[^"]*"$/.test(part) ? part.slice(1, -1) : "x");
    const event = { event: literal(parts[0]) };
    for (let index = 1; index + 1 < parts.length; index += 2) {
      event[literal(parts[index])] = literal(parts[index + 1]);
    }
    return event;
  });
}

describe("isPeerEvent", () => {
  it.each([
    "java-oca/src/main/java/interop/Station.java",
    "java-oca/src/main/java/interop/Csms.java",
    "java-cxf/src/main/java/interop/Station.java",
    "java-cxf/src/main/java/interop/ChargePoint.java",
  ])("accepts every event %s emits", (file) => {
    const events = emittedBy(file);
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) expect([event, isPeerEvent(event)]).toEqual([event, true]);
  });
  it("reads a confirmation as Station.java writes it", () => {
    const confirmation = emittedBy("java-oca/src/main/java/interop/Station.java").find(
      (event) => event.outcome === "confirmation",
    );
    expect(confirmation).toEqual({
      event: "call-result",
      action: "x",
      outcome: "confirmation",
      confirmation: "x",
    });
  });
  it.each([
    [{ event: "call-result", action: "Heartbeat", confirmation: "HeartbeatConfirmation" }],
    [{ event: "call-result", action: "Heartbeat", outcome: "accepted" }],
    [{ event: "call-result", action: "Heartbeat", outcome: "error" }],
    [{ event: "session-opened" }],
    [{ event: "ready", extra: "1" }],
    [{ event: "started" }],
    [[]],
    [null],
  ])("refuses %j", (event) => {
    expect(isPeerEvent(event)).toBe(false);
  });
});

const ok = (action, extra = {}) => ({ action, ok: true, ...extra });
const lost = (action) => ({ action, ok: false, kind: "outcome-unknown" });
const mismatch = (action) => ({
  action,
  ok: false,
  kind: "invalid-response",
  message: "The response was refused: action-mismatch",
});

describe("steveAccepted", () => {
  const passing = [
    ok("BootNotification", { status: "Accepted" }),
    ok("Heartbeat"),
    ok("StatusNotification"),
  ];
  it("accepts the three CALLs answered, the boot Accepted", () => {
    expect(steveAccepted({ sdk: passing })).toEqual([]);
  });
  it.each([
    ["a boot alone", [passing[0]]],
    ["a missing CALL", passing.slice(0, 2)],
    ["a duplicated CALL", [...passing, ok("Heartbeat")]],
    ["another order", [passing[0], passing[2], passing[1]]],
    ["a failed CALL", [passing[0], lost("Heartbeat"), passing[2]]],
    ["a Rejected boot", [ok("BootNotification", { status: "Rejected" }), ...passing.slice(1)]],
  ])("refuses %s", (_, sdk) => {
    expect(steveAccepted({ sdk })).not.toEqual([]);
  });
});

describe("steveAccepted12, steveAccepted15", () => {
  const sdk = [
    ok("BootNotification", { status: "Accepted" }),
    ok("Heartbeat"),
    ok("StatusNotification"),
  ];
  const received = (form) =>
    STATION_ACTIONS.map((action) => ({ status: 200, wsaAction: form(action) }));
  const slash12 = (action) => `urn://Ocpp/Cs/2010/08/CentralSystemService/${action}Response`;
  const wsdl = (action) => `/${action}Response`;
  it("accept the CALLs answered with the actions SteVe was measured to send", () => {
    expect(steveAccepted12({ sdk, received: received(slash12) })).toEqual([]);
    expect(steveAccepted15({ sdk, received: received(wsdl) })).toEqual([]);
  });
  it.each([
    ["1.2 answered with the WSDL form", steveAccepted12, received(wsdl)],
    [
      "1.2 answered with the canonical form",
      steveAccepted12,
      received((action) => `urn://Ocpp/Cs/2010/08/:CentralSystemService:${action}Response`),
    ],
    ["1.5 answered with the 1.2 form", steveAccepted15, received(slash12)],
    ["an answer missing", steveAccepted15, received(wsdl).slice(1)],
    [
      "an answer over HTTP 500",
      steveAccepted15,
      received(wsdl).map((answer, index) => (index === 1 ? { ...answer, status: 500 } : answer)),
    ],
  ])("refuse %s", (_, expectation, answers) => {
    expect(expectation({ sdk, received: answers })).not.toEqual([]);
  });
  it("refuse what S-steve-16 refuses", () => {
    expect(steveAccepted12({ sdk: sdk.slice(0, 2), received: received(slash12) })).not.toEqual([]);
  });
});

describe("exchangeOf", () => {
  it("reads the addressing of a request and of its answer, whatever the prefixes", () => {
    const request =
      '<soap:Header><Action xmlns="http://www.w3.org/2005/08/addressing">/GetConfiguration</Action><MessageID xmlns="http://www.w3.org/2005/08/addressing">urn:uuid:1</MessageID><To xmlns="http://www.w3.org/2005/08/addressing">http://h:1/</To></soap:Header>';
    const answer =
      "<s:Header><a:Action>/GetConfigurationResponse</a:Action><a:RelatesTo>urn:uuid:1</a:RelatesTo></s:Header>";
    expect(exchangeOf(request, answer)).toEqual({
      action: "/GetConfiguration",
      messageId: "urn:uuid:1",
      to: "http://h:1/",
      answerAction: "/GetConfigurationResponse",
      relatesTo: "urn:uuid:1",
    });
    expect(exchangeOf("<x/>", "<y/>")).toEqual({
      action: undefined,
      messageId: undefined,
      to: undefined,
      answerAction: undefined,
      relatesTo: undefined,
    });
  });
});

describe("steveCallback", () => {
  const from = "http://host.docker.internal:39001/";
  const exchange = (action, id) => ({
    action: `/${action}`,
    messageId: id,
    to: from,
    answerAction:
      action === "ClearCache"
        ? "http://www.w3.org/2005/08/addressing/soap/fault"
        : `/${action}Response`,
    relatesTo: id,
  });
  const report = (action, entries) => ({
    action,
    taskFinished: true,
    successResponses: [],
    errorResponses: [],
    exceptions: [],
    ...entries,
  });
  const passing = () => ({
    sdk: [
      ok("BootNotification", { status: "Accepted" }),
      ok("Heartbeat"),
      ok("StatusNotification"),
    ],
    endpoint: { from, protocol: "ocpp1.6S" },
    handled: [
      { action: "GetConfiguration", payload: { key: [CALLBACK_CONFIGURATION.key] } },
      { action: "ClearCache", payload: {} },
    ],
    exchanges: [exchange("GetConfiguration", "urn:uuid:1"), exchange("ClearCache", "urn:uuid:2")],
    answers: [{ status: 200 }, { status: 500, fault: { code: "Receiver" } }],
    steve: [
      report("GetConfiguration", {
        successResponses: [
          {
            chargeBoxId: "CP-CALLBACK",
            response: { configurationKeys: [CALLBACK_CONFIGURATION], unknownKeys: [] },
          },
        ],
      }),
      report("ClearCache", {
        exceptions: [{ chargeBoxId: "CP-CALLBACK", exceptionMessage: STEVE_FAULT_EXCEPTION }],
      }),
    ],
  });
  it("accepts a callback answered, a refusal carried as a Fault, every exchange correlated", () => {
    expect(steveCallback(passing())).toEqual([]);
  });
  it("reads the configuration back whatever SteVe's key order", () => {
    const result = passing();
    result.steve[0].successResponses[0].response.configurationKeys = [
      { key: "HeartbeatInterval", value: "300", readonly: false },
    ];
    expect(steveCallback(result)).toEqual([]);
  });
  it.each([
    ["a failed station CALL", (r) => (r.sdk[1] = lost("Heartbeat"))],
    ["a JSON protocol", (r) => (r.endpoint.protocol = "ocpp1.6J")],
    ["no callback handled", (r) => (r.handled = [])],
    ["a callback handled twice", (r) => r.handled.push(r.handled[0])],
    ["other keys asked", (r) => (r.handled[0].payload = { key: [] })],
    ["callbacks in another order", (r) => r.exchanges.reverse()],
    ["an uncorrelated answer", (r) => (r.exchanges[0].relatesTo = "urn:uuid:9")],
    [
      "no MessageID",
      (r) => (r.exchanges[1] = { ...r.exchanges[1], messageId: undefined, relatesTo: undefined }),
    ],
    ["another To", (r) => (r.exchanges[0].to = "http://elsewhere/")],
    ["a missing answer", (r) => r.answers.pop()],
    [
      "a configuration answered with a Fault",
      (r) => (r.answers[0] = { status: 500, fault: { code: "Receiver" } }),
    ],
    ["a refusal answered without a Fault", (r) => (r.answers[1] = { status: 200 })],
    ["an unfinished task", (r) => (r.steve[0].taskFinished = false)],
    ["no configuration read", (r) => (r.steve[0].successResponses = [])],
    ["another station read", (r) => (r.steve[0].successResponses[0].chargeBoxId = "CP1")],
    [
      "a configuration exception",
      (r) => r.steve[0].exceptions.push({ chargeBoxId: "CP-CALLBACK" }),
    ],
    [
      "a refusal read as a success",
      (r) => r.steve[1].successResponses.push({ chargeBoxId: "CP-CALLBACK" }),
    ],
    ["no refusal reported", (r) => (r.steve[1].exceptions = [])],
    [
      "a refusal reported twice",
      (r) => r.steve[1].errorResponses.push({ chargeBoxId: "CP-CALLBACK" }),
    ],
    ["a refusal of another station", (r) => (r.steve[1].exceptions[0].chargeBoxId = "CP1")],
    ["no SteVe report", (r) => (r.steve = [])],
    ["a second report of the same operation", (r) => r.steve.push(r.steve[0])],
    ["a second refusal report", (r) => r.steve.splice(1, 0, r.steve[1])],
    ["reports in another order", (r) => r.steve.reverse()],
    [
      "a refusal SteVe reads as an error response",
      (r) => {
        r.steve[1].exceptions = [];
        r.steve[1].errorResponses = [{ chargeBoxId: "CP-CALLBACK", errorCode: "InternalError" }];
      },
    ],
    ["another exception", (r) => (r.steve[1].exceptions[0].exceptionMessage = "timeout")],
    ["another configuration read", (r) => (r.steve[0].successResponses[0].response = {})],
    [
      "another configuration value",
      (r) =>
        (r.steve[0].successResponses[0].response.configurationKeys = [
          { ...CALLBACK_CONFIGURATION, value: "60" },
        ]),
    ],
    [
      "an extra configuration field",
      (r) =>
        (r.steve[0].successResponses[0].response.configurationKeys = [
          { ...CALLBACK_CONFIGURATION, extra: 1 },
        ]),
    ],
    ["a Sender refusal", (r) => (r.answers[1] = { status: 400, fault: { code: "Sender" } })],
    [
      "a refusal without the Fault action",
      (r) => (r.exchanges[1].answerAction = "/ClearCacheResponse"),
    ],
    ["an answer with another action", (r) => (r.exchanges[0].answerAction = "/Other")],
  ])("refuses %s", (_, mutate) => {
    const result = passing();
    mutate(result);
    expect(steveCallback(result)).not.toEqual([]);
  });
});

describe("steveCallback15, steveCallback12", () => {
  const from = "http://host.docker.internal:39001/";
  const legacyStation = (form) => ({
    sdk: [
      ok("BootNotification", { status: "Accepted" }),
      ok("Heartbeat"),
      ok("StatusNotification"),
    ],
    received: STATION_ACTIONS.map((action) => ({ status: 200, wsaAction: form(action) })),
  });
  const exchange = (action, answerAction, id) => ({
    action: `/${action}`,
    messageId: id,
    to: from,
    answerAction,
    relatesTo: id,
  });
  const fault = "http://www.w3.org/2005/08/addressing/soap/fault";
  const refusal = (identity) => ({
    action: "ClearCache",
    taskFinished: true,
    successResponses: [],
    errorResponses: [],
    exceptions: [{ chargeBoxId: identity, exceptionMessage: STEVE_FAULT_EXCEPTION }],
  });
  const passing12 = () => ({
    ...legacyStation((action) => `urn://Ocpp/Cs/2010/08/CentralSystemService/${action}Response`),
    endpoint: { from, protocol: "ocpp1.2S" },
    handled: [
      { action: "ChangeConfiguration", payload: { key: "HeartbeatInterval", value: "300" } },
      { action: "ClearCache", payload: {} },
    ],
    exchanges: [
      exchange(
        "ChangeConfiguration",
        "urn://Ocpp/Cp/2010/08/:ChargePointService:ChangeConfigurationResponse",
        "urn:uuid:1",
      ),
      exchange("ClearCache", fault, "urn:uuid:2"),
    ],
    answers: [{ status: 200 }, { status: 500, fault: { code: "Receiver" } }],
    steve: [
      {
        action: "ChangeConfiguration",
        taskFinished: true,
        successResponses: [{ chargeBoxId: "CP-12-CALLBACK", response: "Accepted" }],
        errorResponses: [],
        exceptions: [],
      },
      refusal("CP-12-CALLBACK"),
    ],
  });
  const passing15 = () => ({
    ...legacyStation((action) => `/${action}Response`),
    endpoint: { from, protocol: "ocpp1.5S" },
    handled: [
      { action: "GetConfiguration", payload: { key: [CALLBACK_CONFIGURATION.key] } },
      { action: "ClearCache", payload: {} },
    ],
    exchanges: [
      exchange("GetConfiguration", "/GetConfigurationResponse", "urn:uuid:1"),
      exchange("ClearCache", fault, "urn:uuid:2"),
    ],
    answers: [{ status: 200 }, { status: 500, fault: { code: "Receiver" } }],
    steve: [
      {
        action: "GetConfiguration",
        taskFinished: true,
        successResponses: [
          {
            chargeBoxId: "CP-15-CALLBACK",
            response: { configurationKeys: [CALLBACK_CONFIGURATION], unknownKeys: [] },
          },
        ],
        errorResponses: [],
        exceptions: [],
      },
      refusal("CP-15-CALLBACK"),
    ],
  });
  it("accept the callbacks of each version, answered with that version's actions", () => {
    expect(steveCallback12(passing12())).toEqual([]);
    expect(steveCallback15(passing15())).toEqual([]);
  });
  it.each([
    ["a 1.6 protocol", (r) => (r.endpoint.protocol = "ocpp1.6S")],
    ["a JSON protocol", (r) => (r.endpoint.protocol = "ocpp1.2J")],
    ["another value asked", (r) => (r.handled[0].payload.value = "60")],
    ["a key list asked", (r) => (r.handled[0].payload = { key: ["HeartbeatInterval"] })],
    [
      "the 1.2 answer in the alternative form",
      (r) =>
        (r.exchanges[0].answerAction =
          "urn://Ocpp/Cp/2010/08/ChargePointService/ChangeConfigurationResponse"),
    ],
    [
      "the 1.2 answer in the WSDL form of 1.6",
      (r) => (r.exchanges[0].answerAction = "/ChangeConfigurationResponse"),
    ],
    [
      "a change SteVe read as Rejected",
      (r) => (r.steve[0].successResponses[0].response = "Rejected"),
    ],
    ["a change of another station", (r) => (r.steve[0].successResponses[0].chargeBoxId = "CP1")],
    ["a GetConfiguration instead", (r) => (r.handled[0].action = "GetConfiguration")],
    [
      "the station answered with the 1.6 action",
      (r) => (r.received[0].wsaAction = "/BootNotificationResponse"),
    ],
    ["the refusal of another station", (r) => (r.steve[1].exceptions[0].chargeBoxId = "CP1")],
    ["a second change report", (r) => r.steve.push(r.steve[0])],
  ])("on 1.2, refuse %s", (_, mutate) => {
    const result = passing12();
    mutate(result);
    expect(steveCallback12(result)).not.toEqual([]);
  });
  it.each([
    ["a 1.2 protocol", (r) => (r.endpoint.protocol = "ocpp1.2S")],
    ["the 1.6 identity", (r) => (r.steve[0].successResponses[0].chargeBoxId = "CP-CALLBACK")],
    ["a ChangeConfiguration instead", (r) => (r.handled[0].action = "ChangeConfiguration")],
    [
      "an answer in the 1.2 form",
      (r) =>
        (r.exchanges[0].answerAction =
          "urn://Ocpp/Cp/2010/08/:ChargePointService:GetConfigurationResponse"),
    ],
  ])("on 1.5, refuse %s", (_, mutate) => {
    const result = passing15();
    mutate(result);
    expect(steveCallback15(result)).not.toEqual([]);
  });
});

describe("steveUnknown", () => {
  const rejected = ok("BootNotification", { status: "Rejected" });
  it("accepts a Rejected boot, then the two CALLs refused as SteVe refuses them", () => {
    expect(
      steveUnknown({ sdk: [rejected, mismatch("Heartbeat"), mismatch("StatusNotification")] }),
    ).toEqual([]);
  });
  it.each([
    ["a boot alone", [rejected]],
    ["one CALL after the boot", [rejected, mismatch("Heartbeat")]],
    [
      "an Accepted boot",
      [
        ok("BootNotification", { status: "Accepted" }),
        mismatch("Heartbeat"),
        mismatch("StatusNotification"),
      ],
    ],
    ["an answered CALL", [rejected, ok("Heartbeat"), mismatch("StatusNotification")]],
    ["a network failure", [rejected, lost("Heartbeat"), mismatch("StatusNotification")]],
  ])("refuses %s", (_, sdk) => {
    expect(steveUnknown({ sdk })).not.toEqual([]);
  });
});

/** SteVe's Fault for an unknown station, as cxfFaults reads it. */
const cxfRefusal = (action) => ({
  action,
  ok: false,
  kind: "remote",
  code: "Sender",
  subcodes: ["SecurityError"],
  deviations: ["cxf-fault-action", "sender-on-500"],
});

describe("steveUnknownCxf", () => {
  const rejected = ok("BootNotification", { status: "Rejected" });
  it("accepts a Rejected boot, then SteVe's two Faults read with both deviations", () => {
    expect(
      steveUnknownCxf({
        sdk: [rejected, cxfRefusal("Heartbeat"), cxfRefusal("StatusNotification")],
      }),
    ).toEqual([]);
  });
  it.each([
    ["the default refusal", [rejected, mismatch("Heartbeat"), cxfRefusal("StatusNotification")]],
    ["one CALL after the boot", [rejected, cxfRefusal("Heartbeat")]],
    ["an answered CALL", [rejected, ok("Heartbeat"), cxfRefusal("StatusNotification")]],
    ["a network failure", [rejected, lost("Heartbeat"), cxfRefusal("StatusNotification")]],
  ])("refuses %s", (_, sdk) => {
    expect(steveUnknownCxf({ sdk })).not.toEqual([]);
  });
});

describe("isUnknownStationRefusal", () => {
  it("is, by default, the refusal for CXF's action, and nothing else", () => {
    expect(isUnknownStationRefusal(mismatch("Heartbeat"))).toBe(true);
    // Read as a Fault, it is not what the default SDK does.
    expect(isUnknownStationRefusal(cxfRefusal("Heartbeat"))).toBe(false);
    expect(
      isUnknownStationRefusal({
        ...mismatch("Heartbeat"),
        message: "The RelatesTo of the response is not the request's MessageID",
      }),
    ).toBe(false);
    expect(isUnknownStationRefusal(lost("Heartbeat"))).toBe(false);
    expect(isUnknownStationRefusal(ok("Heartbeat"))).toBe(false);
  });
  it.each([
    ["another subcode", { subcodes: ["ProtocolError"] }],
    ["an added subcode", { subcodes: ["SecurityError", "ProtocolError"] }],
    ["Receiver", { code: "Receiver" }],
    ["no deviation", { deviations: undefined }],
    ["one deviation alone", { deviations: ["cxf-fault-action"] }],
  ])("is, with cxfFaults, SteVe's Fault exactly, not with %s", (_, change) => {
    const cxfFaults = { cxfFaults: true };
    expect(isUnknownStationRefusal(cxfRefusal("Heartbeat"), cxfFaults)).toBe(true);
    expect(isUnknownStationRefusal({ ...cxfRefusal("Heartbeat"), ...change }, cxfFaults)).toBe(
      false,
    );
    expect(isUnknownStationRefusal(mismatch("Heartbeat"), cxfFaults)).toBe(false);
    expect(isUnknownStationRefusal(lost("Heartbeat"), cxfFaults)).toBe(false);
  });
});

describe("ocaStation", () => {
  const passing = {
    sdk: STATION_ACTIONS.map(lost),
    peer: [{ event: "ready" }, { event: "session-opened", identity: "CP1" }],
    answers: [],
  };
  it("accepts every CALL lost after the session opened", () => {
    expect(ocaStation(passing)).toEqual([]);
  });
  it.each([
    ["a missing CALL", { ...passing, sdk: passing.sdk.slice(1) }],
    [
      "an answered CALL",
      {
        ...passing,
        sdk: [ok("BootNotification", { status: "Accepted" }), ...passing.sdk.slice(1)],
      },
    ],
    [
      "another failure",
      { ...passing, sdk: [mismatch("BootNotification"), ...passing.sdk.slice(1)] },
    ],
    ["no session", { ...passing, peer: [{ event: "ready" }] }],
    [
      "a request the CSMS read",
      { ...passing, peer: [...passing.peer, { event: "call-received", action: "Heartbeat" }] },
    ],
  ])("refuses %s", (_, result) => {
    expect(ocaStation(result)).not.toEqual([]);
  });
});

describe("ocaCsms", () => {
  const refused = { status: 400, fault: { code: "Sender", subcode: "ActionNotSupported" } };
  const passing = {
    sdk: [],
    answers: [refused, refused],
    peer: [
      { event: "call-result", action: "BootNotification", outcome: "timeout" },
      { event: "call-result", action: "Heartbeat", outcome: "timeout" },
      { event: "done" },
    ],
  };
  it("accepts both requests refused and both CALLs of the station unconfirmed", () => {
    expect(ocaCsms(passing)).toEqual([]);
  });
  const confirmed = {
    event: "call-result",
    action: "Heartbeat",
    outcome: "confirmation",
    confirmation: "HeartbeatConfirmation",
  };
  it.each([
    [
      "a confirmation as Station.java writes it",
      { ...passing, peer: [passing.peer[0], confirmed, passing.peer[2]] },
    ],
    ["a missing CALL", { ...passing, peer: [passing.peer[0], passing.peer[2]] }],
    ["no done", { ...passing, peer: passing.peer.slice(0, 2) }],
    ["one answer", { ...passing, answers: [refused] }],
    [
      "another answer",
      { ...passing, answers: [refused, { status: 500, fault: { code: "Receiver" } }] },
    ],
    ["a session", { ...passing, sdk: [{ event: "session-opened" }] }],
  ])("refuses %s", (_, result) => {
    expect(ocaCsms(result)).not.toEqual([]);
  });
});

describe("cxfCsms", () => {
  const passing = JSON.parse(
    readFileSync(
      new URL("../../../docs/interop/evidence/soap/C-cxf-16.json", import.meta.url),
      "utf8",
    ),
  );
  const edit = (change) => {
    const result = structuredClone(passing);
    change(result);
    return result;
  };
  it("accepts the committed evidence", () => {
    expect(cxfCsms(passing)).toEqual([]);
  });
  it.each([
    ["a boot not Accepted", (r) => (r.peer[1].confirmation = "Rejected")],
    [
      "a CALL of the station failed",
      (r) => (r.peer[2] = { ...r.peer[2], outcome: "error", error: "x" }),
    ],
    ["a CALL of the station missing", (r) => r.peer.splice(3, 1)],
    ["a request not received", (r) => r.peer.splice(6, 1)],
    ["no done", (r) => r.peer.pop()],
    ["an answer with a Fault", (r) => (r.answers[1] = { status: 400, fault: { code: "Sender" } })],
    [
      "a second session",
      (r) => r.sdk.push({ event: "logical-connection-opened", identity: "CP-CXF" }),
    ],
    [
      "a session closed",
      (r) => r.sdk.push({ event: "logical-connection-closed", identity: "CP-CXF" }),
    ],
    ["another configuration value", (r) => (r.sdkCalls[0].value.configurationKey[0].value = "60")],
    ["an added configuration key", (r) => r.sdkCalls[0].value.configurationKey.push({ key: "x" })],
    ["a configuration member more", (r) => (r.sdkCalls[0].value.configurationKey[0].extra = 1)],
    ["a Reset Rejected", (r) => (r.sdkCalls[1].status = "Rejected")],
    ["a Reset failed", (r) => (r.sdkCalls[1] = { action: "Reset", ok: false, kind: "remote" })],
    ["ClearCache answered", (r) => (r.sdkCalls[2] = { action: "ClearCache", ok: true })],
    [
      "ClearCache failed otherwise",
      (r) => (r.sdkCalls[2] = { action: "ClearCache", ok: false, kind: "outcome-unknown" }),
    ],
    ["a callback missing", (r) => r.callbacks.pop()],
    ["a callback uncorrelated", (r) => (r.callbacks[0].relatesTo = "urn:other")],
    ["a request missing", (r) => r.exchanges.pop()],
    ["a request uncorrelated", (r) => (r.exchanges[1].relatesTo = undefined)],
    ["a request answered with another action", (r) => (r.exchanges[0].answerAction = "/Other")],
  ])("refuses %s", (_, change) => {
    expect(cxfCsms(edit(change))).not.toEqual([]);
  });
});

describe("createScope", () => {
  it("runs every step, last first, and throws the first failure after all ran", async () => {
    const scope = createScope();
    const ran = [];
    scope.defer(() => ran.push("first"));
    scope.defer(() => {
      ran.push("second");
      throw new Error("second");
    });
    scope.defer(async () => ran.push("third"));
    await expect(scope.close()).rejects.toThrow("second");
    expect(ran).toEqual(["third", "second", "first"]);
  });
  it("acquires nothing once closing, and releases at once what is deferred late", async () => {
    const scope = createScope();
    expect(() => scope.open()).not.toThrow();
    await scope.close();
    expect(() => scope.open()).toThrow("The cell went on after its scope closed");
    const released = [];
    scope.defer(async () => released.push("late"));
    scope.defer(() => {
      throw new Error("ignored");
    });
    await scope.drained();
    expect(released).toEqual(["late"]);
  });
});

describe("faultOf12", () => {
  it("reads the code and subcode whatever the prefixes", () => {
    const body =
      "<soap:Fault><soap:Code><soap:Value>soap:Sender</soap:Value><soap:Subcode>" +
      '<soap:Value xmlns:ns1="urn://Ocpp/Cs/2015/10/">ns1:SecurityError</soap:Value>' +
      "</soap:Subcode></soap:Code></soap:Fault>";
    expect(faultOf12(body)).toEqual({ code: "Sender", subcode: "SecurityError" });
    expect(faultOf12("<Code><Value>Receiver</Value></Code>")).toEqual({ code: "Receiver" });
    expect(faultOf12("<Envelope/>")).toBeUndefined();
  });
});

const committed = (cell) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../docs/interop/evidence/soap-simulator/${cell}.json`, import.meta.url),
      "utf8",
    ),
  );
const edited = (passing) => (change) => {
  const result = structuredClone(passing);
  change(result);
  return result;
};

describe("simulator16", () => {
  const passing = committed("C-sim-16");
  const edit = edited(passing);
  it("accepts the committed evidence", () => {
    expect(simulator16(passing)).toEqual([]);
  });
  it.each([
    ["a request refused", (r) => r.refused.push({ action: "MeterValues", code: "x" })],
    ["an answer off 200", (r) => (r.answers[0] = { status: 500, fault: { code: "Receiver" } })],
    ["an answer missing", (r) => r.answers.pop()],
    ["a response unrelated", (r) => (r.exchanges[2].relatesTo = "uuid:other")],
    ["a response of another action", (r) => (r.exchanges[4].answerAction = "/HeartbeatResponse")],
    ["the triggered Heartbeat missing", (r) => r.received.pop()],
    ["a request and its answer missing", (r) => (r.answers.pop(), r.exchanges.pop())],
    ["no wire exchange at all", (r) => ((r.answers = []), (r.exchanges = []))],
    [
      "two wire requests swapped",
      (r) => ([r.exchanges[0], r.exchanges[1]] = [r.exchanges[1], r.exchanges[0]]),
    ],
    ["a wire request substituted", (r) => (r.exchanges[8].action = "/Heartbeat")],
    [
      "an answer with a Fault",
      (r) => (r.answers[1] = { status: 200, fault: { code: "Receiver" } }),
    ],
    ["a request more", (r) => r.received.push("Heartbeat")],
    ["an error of the simulator", (r) => r.simulator.push("[OCPP] SOAP Heartbeat failed")],
    ["UnlockConnector refused", (r) => (r.sdkCalls[0] = { action: "UnlockConnector", ok: false })],
    [
      "GetCompositeSchedule answered",
      (r) => (r.sdkCalls[10] = { action: "GetCompositeSchedule", ok: true, status: "Accepted" }),
    ],
    ["another status", (r) => (r.sdkCalls[8].status = "Rejected")],
    ["a callback missing", (r) => r.sdkCalls.pop()],
    ["an answer of the station unrelated", (r) => (r.callbacks[1].relatesTo = "urn:uuid:x")],
    ["an answer of the station missing", (r) => r.callbacks.splice(2, 1)],
    ["another answer action", (r) => (r.callbacks[0].answerAction = "/ResetResponse")],
  ])("refuses %s", (_, change) => {
    expect(simulator16(edit(change))).not.toEqual([]);
  });
});

describe("simulator15", () => {
  const passing = committed("C-sim-15");
  const edit = edited(passing);
  it("accepts the committed evidence", () => {
    expect(simulator15(passing)).toEqual([]);
  });
  it.each([
    ["a request refused", (r) => r.refused.push({ action: "MeterValues", code: "x" })],
    ["an answer off 200", (r) => (r.answers[3] = { status: 400, fault: { code: "Sender" } })],
    ["an answer missing", (r) => r.answers.pop()],
    ["a response unrelated", (r) => (r.exchanges[2].relatesTo = "uuid:other")],
    ["a response of another action", (r) => (r.exchanges[4].answerAction = "/HeartbeatResponse")],
    ["a request less", (r) => r.received.splice(8, 1)],
    ["a request and its answer missing", (r) => (r.answers.pop(), r.exchanges.pop())],
    ["no wire exchange at all", (r) => ((r.answers = []), (r.exchanges = []))],
    [
      "two wire requests swapped",
      (r) => ([r.exchanges[0], r.exchanges[1]] = [r.exchanges[1], r.exchanges[0]]),
    ],
    ["a wire request substituted", (r) => (r.exchanges[8].action = "/Heartbeat")],
    [
      "an answer with a Fault",
      (r) => (r.answers[1] = { status: 200, fault: { code: "Receiver" } }),
    ],
    ["a request more", (r) => r.received.push("Heartbeat")],
    ["an error of the simulator", (r) => r.simulator.push("[OCPP] SOAP Heartbeat failed")],
    ["UnlockConnector answered", (r) => (r.sdkCalls[0] = { action: "UnlockConnector", ok: true })],
    ["a callback failed", (r) => (r.sdkCalls[3] = { action: "ClearCache", ok: false, kind: "x" })],
    ["another status", (r) => (r.sdkCalls[5].status = "Accepted")],
    ["a callback missing", (r) => r.sdkCalls.pop()],
    ["an answer of the station unrelated", (r) => (r.callbacks[1].relatesTo = "urn:uuid:x")],
    ["an answer of the station missing", (r) => r.callbacks.splice(2, 1)],
    ["another answer action", (r) => (r.callbacks[0].answerAction = "/ResetResponse")],
  ])("refuses %s", (_, change) => {
    expect(simulator15(edit(change))).not.toEqual([]);
  });
});

describe("simulator12", () => {
  const passing = committed("C-sim-12");
  const edit = edited(passing);
  it("accepts the committed evidence", () => {
    expect(simulator12(passing)).toEqual([]);
  });
  it.each([
    [
      "the boot answered with the / form",
      (r) => (r.exchanges[0].answerAction = "/BootNotificationResponse"),
    ],
    ["a request more", (r) => r.received.push("StatusNotification")],
    ["no wire exchange at all", (r) => ((r.answers = []), (r.exchanges = []))],
    [
      "a wire request more",
      (r) => (r.exchanges.push(r.exchanges[0]), r.answers.push(r.answers[0])),
    ],
    ["the wire request substituted", (r) => (r.exchanges[0].action = "/Heartbeat")],
    ["no refusal logged", (r) => (r.simulator = [])],
    ["another error logged", (r) => r.simulator.push("[OCPP] SOAP Heartbeat failed")],
    [
      "a callback answered",
      (r) => (r.sdkCalls[0] = { action: "UnlockConnector", ok: true, status: "Accepted" }),
    ],
    [
      "a callback failed otherwise",
      (r) => (r.sdkCalls[1] = { action: "ChangeConfiguration", ok: false, kind: "remote" }),
    ],
    ["a callback missing", (r) => r.sdkCalls.pop()],
    [
      "an answer of the station in the : form",
      (r) =>
        (r.callbacks[0].answerAction =
          "urn://Ocpp/Cp/2010/08/:ChargePointService:UnlockConnectorResponse"),
    ],
  ])("refuses %s", (_, change) => {
    expect(simulator12(edit(change))).not.toEqual([]);
  });
});
