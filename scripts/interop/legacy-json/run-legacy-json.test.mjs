// The pure parts of the 1.2J/1.5J harness against SteVe (#90): its command
// line, the normalisation that makes two runs compare byte for byte, the
// recording client, how SteVe's REST answers are read, and what each cell
// requires — the committed evidence must pass it, and each divergence, if it
// went away or changed, must fail it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  DIVERGENCES,
  cells,
  expectation,
  frameOf,
  normalise,
  parseArguments,
  plan,
  recorded,
  sdkOutcome,
  stationAnswers,
  steveOutcome,
} from "./run-legacy-json.mjs";

const committed = (id) =>
  JSON.parse(
    readFileSync(new URL(`../../../docs/interop/evidence/legacy-json/${id}.json`, import.meta.url)),
  );

describe("parseArguments", () => {
  it("takes one output directory and --write-evidence", () => {
    expect(parseArguments(["out"])).toEqual({ out: "out", writeEvidence: false });
    expect(parseArguments(["--write-evidence", "out"])).toEqual({
      out: "out",
      writeEvidence: true,
    });
  });

  it.each([[[]], [["a", "b"]], [["out", "--other"]]])("refuses %j", (argv) => {
    expect(() => parseArguments(argv)).toThrow(TypeError);
  });
});

describe("normalise", () => {
  it("replaces ids, times and SteVe's numbers, and sorts keys", () => {
    expect(
      normalise({
        z: "2026-12-13T15:10:59.864Z",
        transactionId: 7,
        connectorId: 1,
        a: ["8cd091c9-7334-423b-9db8-90b67704fc1e"],
      }),
    ).toStrictEqual({ a: ["<uuid>"], connectorId: 1, transactionId: "<id>", z: "<time>" });
    expect(JSON.stringify(normalise({ b: 1, a: { d: 1, c: 2 } }))).toBe(
      '{"a":{"c":2,"d":1},"b":1}',
    );
  });
});

describe("frameOf", () => {
  it("parses a frame and hides its message id", () => {
    expect(frameOf("sent", '[2,"x","Heartbeat",{}]')).toStrictEqual({
      direction: "sent",
      frame: [2, "<id>", "Heartbeat", {}],
    });
  });

  it("keeps text that is not JSON as it came", () => {
    expect(frameOf("received", "not json")).toStrictEqual({
      direction: "received",
      text: "not json",
    });
  });
});

describe("recorded", () => {
  it("records each text frame sent and received, and changes nothing else", () => {
    const sent = [];
    const heard = [];
    const socket = {
      readyState: 1,
      protocol: "ocpp1.5",
      send: (text) => sent.push(text),
      sendWithCompletion: (text, done) => (sent.push(text), done()),
      listen: (listener) => listener.text('[3,"b",{}]'),
      close: () => {},
    };
    const outcomes = [];
    const client = {
      capabilities: { headers: true },
      open: (_url, _protocols, _limits, done) => {
        done({ kind: "open", socket });
        done({ kind: "http-status", status: 404 });
        return () => {};
      },
    };
    const wire = [];
    const wrapped = recorded(client, wire);
    expect(wrapped.capabilities).toStrictEqual({ headers: true });
    wrapped.open("ws://h", ["ocpp1.5"], { maxFrameBytes: 1 }, (outcome) => outcomes.push(outcome));
    const [opened, refused] = outcomes;
    expect(refused).toStrictEqual({ kind: "http-status", status: 404 });
    expect(opened.socket.protocol).toBe("ocpp1.5");
    expect(opened.socket.readyState).toBe(1);
    opened.socket.send('[2,"a","Heartbeat",{}]');
    let completed = false;
    opened.socket.sendWithCompletion('[3,"c",{}]', () => (completed = true));
    opened.socket.listen({ text: (data) => heard.push(data) });
    expect(sent).toStrictEqual(['[2,"a","Heartbeat",{}]', '[3,"c",{}]']);
    expect(completed).toBe(true);
    expect(heard).toStrictEqual(['[3,"b",{}]']);
    expect(wire).toStrictEqual([
      { direction: "sent", frame: [2, "<id>", "Heartbeat", {}] },
      { direction: "sent", frame: [3, "<id>", {}] },
      { direction: "received", frame: [3, "<id>", {}] },
    ]);
  });

  it("gives no sendWithCompletion to a socket that has none", () => {
    const outcomes = [];
    const socket = { send: () => {}, listen: () => {} };
    recorded({ open: (_u, _p, _l, done) => done({ kind: "open", socket }) }, []).open(
      "ws://h",
      [],
      { maxFrameBytes: 1 },
      (outcome) => outcomes.push(outcome),
    );
    expect(outcomes[0].socket.sendWithCompletion).toBeUndefined();
  });
});

describe("steveOutcome", () => {
  const answered = (json) => steveOutcome({ status: 200, json: { taskFinished: true, ...json } });

  it("reads the one station's success, CALLERROR or exception", () => {
    expect(answered({ successResponses: [{ chargeBoxId: "X", response: "Accepted" }] })).toEqual({
      rest: 200,
      outcome: "success",
      response: "Accepted",
    });
    expect(answered({ errorResponses: [{ errorCode: "FormationViolation" }] })).toEqual({
      rest: 200,
      outcome: "call-error",
      errorCode: "FormationViolation",
    });
    expect(answered({ exceptions: [{ exceptionMessage: "Accepted" }] })).toEqual({
      rest: 200,
      outcome: "exception",
      message: "Accepted",
    });
    expect(answered({})).toEqual({ rest: 200, outcome: "none" });
  });

  it("tells an unfinished task and a refusal before any CALL apart", () => {
    expect(steveOutcome({ status: 200, json: { taskFinished: false } })).toEqual({
      rest: 200,
      outcome: "unfinished",
    });
    expect(steveOutcome({ status: 400, json: { message: "not active" } })).toEqual({
      rest: 400,
      message: "not active",
    });
  });
});

describe("sdkOutcome", () => {
  it("keeps the response, or the kind and codes of a failure", () => {
    expect(sdkOutcome("Heartbeat", { ok: true, value: { currentTime: "t" } })).toEqual({
      action: "Heartbeat",
      ok: true,
      response: { currentTime: "t" },
    });
    expect(
      sdkOutcome("MeterValues", {
        ok: false,
        error: { kind: "remote", code: "PropertyConstraintViolation" },
      }),
    ).toEqual({
      action: "MeterValues",
      ok: false,
      kind: "remote",
      code: "PropertyConstraintViolation",
    });
    expect(
      sdkOutcome("MeterValues", {
        ok: false,
        error: { kind: "invalid-payload", failure: { code: "FormationViolation" } },
      }),
    ).toEqual({
      action: "MeterValues",
      ok: false,
      kind: "invalid-payload",
      validation: "FormationViolation",
    });
  });
});

describe("plan", () => {
  it.each(["1.2", "1.5"])("answers every CALL of SteVe's in %s, and runs Reset last", (version) => {
    const steps = plan(version);
    const answers = stationAnswers(version);
    for (const step of steps.filter(({ initiator }) => initiator === "steve")) {
      expect(answers).toHaveProperty(step.action);
    }
    expect(steps.at(-1).action).toBe("Reset");
  });

  it("has the 1.5 actions in 1.5 only", () => {
    const actions = (version) => plan(version).map(({ action }) => action);
    for (const action of ["DataTransfer", "GetConfiguration", "ReserveNow", "SendLocalList"]) {
      expect(actions("1.5")).toContain(action);
      expect(actions("1.2")).not.toContain(action);
    }
  });
});

describe.each(cells)("the expectation of $id", (cell) => {
  const result = () => structuredClone(committed(cell.id));

  it("holds on the committed evidence", () => {
    expect(cell.expect(result())).toStrictEqual([]);
  });

  it("fails when the station did not connect", () => {
    expect(cell.expect({ connect: { kind: "http-status", status: 404 } })).toEqual([
      'the station did not connect: {"kind":"http-status","status":404}',
    ]);
  });

  it("fails on another subprotocol", () => {
    const changed = { ...result(), subprotocol: "ocpp1.6" };
    expect(cell.expect(changed).join()).toMatch(/the subprotocol/);
  });

  it("fails when an exchange is missing", () => {
    const changed = result();
    changed.exchanges.splice(2, 1);
    expect(cell.expect(changed).join()).toMatch(/the exchanges was/);
  });

  it("fails when an exchange that must succeed fails", () => {
    const changed = result();
    const heartbeat = changed.exchanges.find(({ action }) => action === "Heartbeat");
    Object.assign(heartbeat, { ok: false, kind: "timeout" });
    expect(cell.expect(changed).join()).toMatch(/Heartbeat failed/);
  });

  it("fails on a boot that was not Accepted", () => {
    const changed = result();
    changed.exchanges.find(({ action }) => action === "BootNotification").response.status =
      "Pending";
    expect(cell.expect(changed).join()).toMatch(/the boot was Pending/);
  });

  it.each(Object.keys(DIVERGENCES[cell.version]))("fails when %s no longer diverges", (name) => {
    const changed = result();
    const exchange = changed.exchanges.find(
      (candidate) =>
        (candidate.variant === undefined
          ? candidate.action
          : `${candidate.action} ${candidate.variant}`) === name,
    );
    if (exchange.initiator === "station") {
      for (const key of ["kind", "code"]) delete exchange[key];
      exchange.ok = true;
    } else {
      for (const key of ["message", "errorCode"]) delete exchange[key];
      exchange.outcome = "success";
    }
    expect(cell.expect(changed).join()).toMatch(new RegExp(name));
  });

  it("fails when the station handled a CALL it was not asked for", () => {
    const changed = result();
    changed.received.push("ClearCache");
    expect(cell.expect(changed).join()).toMatch(/the CALLs the station handled/);
  });

  it("fails when the SDK refused a frame of SteVe's that it should not", () => {
    const changed = result();
    changed.refusals.push({ type: "invalid-response", action: "Heartbeat" });
    expect(cell.expect(changed).join()).toMatch(/the SDK's refusals/);
  });
});

describe("the 1.5 cell's unsolicited GetConfiguration", () => {
  it("fails when SteVe did not send it", () => {
    const changed = structuredClone(committed("J-steve-15"));
    const unsolicited = changed.exchanges.find(({ variant }) => variant === "on connection");
    unsolicited.outcome = "none";
    expect(expectation("1.5")(changed).join()).toMatch(
      /GetConfiguration on connection did not come/,
    );
  });
});
