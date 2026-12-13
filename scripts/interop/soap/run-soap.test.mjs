// The pure parts of the SOAP interop harness: its command line, the
// normalisation that makes two runs compare byte for byte, and the reading of
// a Fault.
import { describe, expect, it } from "vite-plus/test";
import {
  allSucceeded,
  cells,
  faultOf,
  faultOf12,
  noneSucceeded,
  normalise,
  parseArguments,
  refusedAsUnknown,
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
  it("are positive against a SteVe that knows the station only", () => {
    for (const cell of cells) {
      const expected = { "S-steve-16": allSucceeded, "S-steve-16-unknown": refusedAsUnknown };
      expect(cell.expect).toBe(expected[cell.id] ?? noneSucceeded);
    }
  });
});

describe("allSucceeded", () => {
  const boot = { action: "BootNotification", ok: true, status: "Accepted" };
  it("accepts an accepted boot and answered CALLs", () => {
    expect(allSucceeded({ sdk: [boot, { action: "Heartbeat", ok: true }] })).toEqual([]);
  });
  it("names a failed CALL, a refused boot and a missing boot", () => {
    expect(
      allSucceeded({ sdk: [boot, { action: "Heartbeat", ok: false, kind: "timeout" }] }),
    ).toEqual(["Heartbeat failed: timeout"]);
    expect(allSucceeded({ sdk: [{ ...boot, status: "Pending" }] })).toEqual(["boot Pending"]);
    expect(allSucceeded({ sdk: [] })).toEqual(["no BootNotification was sent"]);
  });
});

describe("noneSucceeded", () => {
  const failed = { sdk: [{ action: "Heartbeat", ok: false }], peer: [], answers: [] };
  it("accepts exchanges that all failed", () => {
    expect(noneSucceeded(failed)).toEqual([]);
    expect(
      noneSucceeded({
        sdk: [],
        peer: [{ event: "call-result", action: "Heartbeat", outcome: "timeout" }],
        answers: [{ status: 400 }],
      }),
    ).toEqual([]);
  });
  it("names any success, on either side, and an empty run", () => {
    expect(noneSucceeded({ ...failed, sdk: [{ action: "Heartbeat", ok: true }] })).toEqual([
      "the SDK's Heartbeat succeeded",
    ]);
    expect(
      noneSucceeded({
        ...failed,
        peer: [{ event: "call-result", action: "Heartbeat", outcome: "confirmation" }],
      }),
    ).toEqual(["the peer's Heartbeat succeeded"]);
    expect(noneSucceeded({ ...failed, answers: [{ status: 200 }] })).toEqual([
      "the SDK answered 200",
    ]);
    expect(noneSucceeded({ sdk: [], peer: [], answers: [] })).toEqual(["nothing was exchanged"]);
  });
});

describe("refusedAsUnknown", () => {
  const rejected = { action: "BootNotification", ok: true, status: "Rejected" };
  const refused = { action: "Heartbeat", ok: false, kind: "remote" };
  it("accepts a Rejected boot followed by refused CALLs", () => {
    expect(refusedAsUnknown({ sdk: [rejected, refused] })).toEqual([]);
  });
  it("names an accepted boot, an answered CALL and a boot alone", () => {
    expect(refusedAsUnknown({ sdk: [{ ...rejected, status: "Accepted" }, refused] })).toEqual([
      "the boot was not Rejected",
    ]);
    expect(refusedAsUnknown({ sdk: [rejected, { action: "Heartbeat", ok: true }] })).toEqual([
      "the SDK's Heartbeat succeeded",
    ]);
    expect(refusedAsUnknown({ sdk: [rejected] })).toEqual(["no CALL followed the boot"]);
    expect(refusedAsUnknown({ sdk: [] })).toEqual([
      "the boot was not Rejected",
      "no CALL followed the boot",
    ]);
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
