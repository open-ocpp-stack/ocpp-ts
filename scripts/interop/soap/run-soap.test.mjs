// The pure parts of the SOAP interop harness: its command line, the
// normalisation that makes two runs compare byte for byte, and the reading of
// a Fault, the contract of the Java peers' events and what each cell requires.
import { describe, expect, it } from "vite-plus/test";
import { readFileSync } from "node:fs";
import {
  STATION_ACTIONS,
  cells,
  createScope,
  faultOf,
  faultOf12,
  isPeerEvent,
  isUnknownStationRefusal,
  normalise,
  ocaCsms,
  ocaStation,
  parseArguments,
  steveAccepted,
  steveUnknown,
} from "./run-soap.mjs";

describe("parseArguments", () => {
  it("takes one output directory, --write-evidence and one --peer", () => {
    expect(parseArguments(["out"])).toEqual({ out: "out", writeEvidence: false, peer: "java" });
    expect(parseArguments(["--write-evidence", "out", "--peer", "steve"])).toEqual({
      out: "out",
      writeEvidence: true,
      peer: "steve",
    });
  });

  it.each([
    [[]],
    [["a", "b"]],
    [["out", "--peer"]],
    [["out", "--peer", "other"]],
    [["out", "--peer", "java", "--peer", "java"]],
    [["out", "--other"]],
  ])("refuses %j", (argv) => {
    expect(() => parseArguments(argv)).toThrow(TypeError);
  });
});

describe("normalise", () => {
  it("drops ports, ids and times, and sorts keys", () => {
    expect(
      JSON.stringify(
        normalise({
          z: "http://127.0.0.1:41234/",
          a: ["urn:uuid:3F1C1E7E-0000-4000-8000-000000000001", "2026-12-13T01:02:03.456Z", 3],
        }),
      ),
    ).toBe('{"a":["urn:uuid:<uuid>","<time>",3],"z":"http://127.0.0.1:<port>/"}');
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
    expect(cells.every((cell) => cell.of === "java" || cell.of === "steve")).toBe(true);
  });
  it("each have the expectation of their own", () => {
    const expected = {
      "S-oca-16": ocaStation,
      "C-oca-16": ocaCsms,
      "S-steve-16": steveAccepted,
      "S-steve-16-unknown": steveUnknown,
    };
    expect(Object.fromEntries(cells.map((cell) => [cell.id, cell.expect]))).toEqual(expected);
  });
});

/**
 * The events the Java sources emit, read from Events.emit(...) calls: a string
 * literal stays itself, any other argument becomes "x".
 */
function emittedBy(file) {
  const source = readFileSync(
    new URL(`java-oca/src/main/java/interop/${file}`, import.meta.url),
    "utf8",
  );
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
  it.each(["Station.java", "Csms.java"])("accepts every event %s emits", (file) => {
    const events = emittedBy(file);
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) expect([event, isPeerEvent(event)]).toEqual([event, true]);
  });
  it("reads a confirmation as Station.java writes it", () => {
    const confirmation = emittedBy("Station.java").find(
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

describe("isUnknownStationRefusal", () => {
  it("is SteVe's Fault, read or refused for its action, and nothing else", () => {
    expect(isUnknownStationRefusal(mismatch("Heartbeat"))).toBe(true);
    const remote = { ok: false, kind: "remote", code: "Sender", subcodes: ["SecurityError"] };
    expect(isUnknownStationRefusal(remote)).toBe(true);
    expect(isUnknownStationRefusal({ ...remote, subcodes: ["ProtocolError"] })).toBe(false);
    expect(isUnknownStationRefusal({ ...remote, code: "Receiver" })).toBe(false);
    expect(
      isUnknownStationRefusal({
        ...mismatch("Heartbeat"),
        message: "The RelatesTo of the response is not the request's MessageID",
      }),
    ).toBe(false);
    expect(isUnknownStationRefusal(lost("Heartbeat"))).toBe(false);
    expect(isUnknownStationRefusal(ok("Heartbeat"))).toBe(false);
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
