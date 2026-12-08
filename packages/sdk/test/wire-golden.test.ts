import { describe, expect, it } from "vite-plus/test";
import { decodeFrame, encodeFrame } from "../src/index.js";
import type { Version } from "../src/index.js";
import { legacy, modern, versions } from "./wire-versions.js";

type Golden = readonly [label: string, wire: string, frame: readonly unknown[]];

// Kinds every version defines: J16 §4.2.1-4.2.3, P4-201/P4-21 §4.2.1-4.2.3.
const everywhere: readonly Golden[] = [
  [
    "CALL (J16 §4.2.1)",
    '[2,"19223201","BootNotification",{"chargePointVendor":"V","chargePointModel":"M"}]',
    [2, "19223201", "BootNotification", { chargePointVendor: "V", chargePointModel: "M" }],
  ],
  [
    "CALL with null payload (J16 Table 4, P4 §4.1.5)",
    '[2,"19223201","Heartbeat",null]',
    [2, "19223201", "Heartbeat", null],
  ],
  ["CALL with an empty payload", '[2,"19223201","Heartbeat",{}]', [2, "19223201", "Heartbeat", {}]],
  [
    "CALLRESULT (J16 §4.2.2)",
    '[3,"19223201",{"currentTime":"2013-02-01T20:53:32.486Z","interval":300}]',
    [3, "19223201", { currentTime: "2013-02-01T20:53:32.486Z", interval: 300 }],
  ],
  ["CALLRESULT with null payload", '[3,"19223201",null]', [3, "19223201", null]],
  [
    "CALLERROR (J16 §4.2.3)",
    '[4,"162376037","NotSupported","SetDisplayMessage not implemented",{}]',
    [4, "162376037", "NotSupported", "SetDisplayMessage not implemented", {}],
  ],
  [
    "CALLERROR with details",
    '[4,"1","GenericError","",{"field":"x","nested":{"n":[1,2]}}]',
    [4, "1", "GenericError", "", { field: "x", nested: { n: [1, 2] } }],
  ],
];

// Signed CALL: 2.0.1 and 2.1 only (P4-201/P4-21 §7.1).
const signed: readonly Golden[] = [
  [
    "signed CALL (P4 §7.1)",
    '[2,"19223201",{"kid":"k1"},"BootNotification-Signed",{"payload":"eyJ9","signature":"c2ln"}]',
    [
      2,
      "19223201",
      { kid: "k1" },
      "BootNotification-Signed",
      { payload: "eyJ9", signature: "c2ln" },
    ],
  ],
  [
    "signed CALL with empty objects",
    '[2,"1",{},"Heartbeat-Signed",{}]',
    [2, "1", {}, "Heartbeat-Signed", {}],
  ],
];

// CALLRESULTERROR (5) and SEND (6): 2.1 only (P4-21 §4.1.3, §4.2.3, §4.2.4).
const v21: readonly Golden[] = [
  [
    "CALLRESULTERROR (P4-21 §4.2.3)",
    '[5,"19223201","ProtocolError","Tariff rejected",{"field":"tariffId"}]',
    [5, "19223201", "ProtocolError", "Tariff rejected", { field: "tariffId" }],
  ],
  [
    "SEND (P4-21 §4.2.4)",
    '[6,"19223201","NotifyPeriodicEventStream",{"id":1,"pending":0,"data":[]}]',
    [6, "19223201", "NotifyPeriodicEventStream", { id: 1, pending: 0, data: [] }],
  ],
  [
    "SEND with null payload",
    '[6,"19223201","NotifyPeriodicEventStream",null]',
    [6, "19223201", "NotifyPeriodicEventStream", null],
  ],
];

type Row = readonly [version: Version, ...Golden];

const golden: readonly Row[] = [
  ...versions.flatMap((version) => everywhere.map((row): Row => [version, ...row])),
  ...modern.flatMap((version) => signed.map((row): Row => [version, ...row])),
  ...v21.map((row): Row => ["2.1", ...row]),
];

/** The matrix rows carry frames of several versions; the type gating is covered in wire-codec.types.ts. */
function encode(frame: readonly unknown[], version: Version) {
  return encodeFrame(frame as never, { version });
}

describe("golden wire for every permitted kind and version", () => {
  it.each(golden)("%s %s encodes to the golden wire", (version, _label, wire, frame) => {
    expect(encode(frame, version)).toStrictEqual({ ok: true, raw: wire });
  });

  it.each(golden)("%s %s decodes from the golden wire", (version, _label, wire, frame) => {
    const result = decodeFrame(wire, { version });
    expect(result).toStrictEqual({ ok: true, raw: wire, frame });
    expect(result.raw).toBe(wire);
  });

  it.each(golden)("%s %s round-trips: encode(decode(wire)) === wire", (version, _label, wire) => {
    const decoded = decodeFrame(wire, { version });
    if (!decoded.ok) throw new Error(`expected a frame, got ${decoded.diagnostic.reason}`);
    expect(encode(decoded.frame, version)).toStrictEqual({ ok: true, raw: wire });
  });
});

type Evidence = readonly [
  version: Version,
  label: string,
  wire: string,
  frame: readonly unknown[],
  reencoded: string,
];

// Decoding keeps the received text as evidence and yields a frame equal by
// value; encoding that frame writes compact JSON in the frame's key order.
const evidence: readonly Evidence[] = [
  ...legacy.map((version): Evidence => [
    version,
    "whitespace between elements",
    '[ 2 , "1" , "Heartbeat" , { } ]',
    [2, "1", "Heartbeat", {}],
    '[2,"1","Heartbeat",{}]',
  ]),
  [
    "2.0.1",
    "newlines and indentation",
    '[\n  3,\n  "1",\n  {\n    "status": "Accepted"\n  }\n]',
    [3, "1", { status: "Accepted" }],
    '[3,"1",{"status":"Accepted"}]',
  ],
  [
    "2.1",
    "payload key order",
    '[3,"1",{"interval":300,"currentTime":"2013-02-01T20:53:32.486Z","status":"Accepted"}]',
    [3, "1", { status: "Accepted", currentTime: "2013-02-01T20:53:32.486Z", interval: 300 }],
    '[3,"1",{"status":"Accepted","currentTime":"2013-02-01T20:53:32.486Z","interval":300}]',
  ],
  ...legacy.map((version): Evidence => [
    version,
    "vendor fields kept in the payload",
    '[2,"1","DataTransfer",{"x-acme": {"debug": true}, "vendorId": "acme"}]',
    [2, "1", "DataTransfer", { vendorId: "acme", "x-acme": { debug: true } }],
    '[2,"1","DataTransfer",{"vendorId":"acme","x-acme":{"debug":true}}]',
  ]),
  [
    "2.1",
    "null payload with spaces",
    '[6, "1", "NotifyPeriodicEventStream", null]',
    [6, "1", "NotifyPeriodicEventStream", null],
    '[6,"1","NotifyPeriodicEventStream",null]',
  ],
  [
    "2.0.1",
    "unicode escapes",
    '[4,"1","GenericError","Caf\\u00e9 \\u2013 \\ud83d\\udd0c",{}]',
    [4, "1", "GenericError", "Café – 🔌", {}],
    '[4,"1","GenericError","Café – 🔌",{}]',
  ],
  [
    "2.1",
    "escaped solidus",
    '[2,"1","DataTransfer",{"data":"a\\/b"}]',
    [2, "1", "DataTransfer", { data: "a/b" }],
    '[2,"1","DataTransfer",{"data":"a/b"}]',
  ],
];

describe("decoding keeps evidence that encoding re-serialises", () => {
  it.each(evidence)("%s %s", (version, _label, wire, frame, reencoded) => {
    const decoded = decodeFrame(wire, { version });
    expect(decoded).toStrictEqual({ ok: true, raw: wire, frame });
    expect(decoded.raw).toBe(wire);
    expect(encode(frame, version)).toStrictEqual({ ok: true, raw: reencoded });
    expect(reencoded).not.toBe(wire);
  });

  it("keeps the received key order, so only a value-equal frame re-serialises differently", () => {
    const wire = '[3,"1",{"interval":300,"status":"Accepted"}]';
    const decoded = decodeFrame(wire, { version: "2.1" });
    if (!decoded.ok) throw new Error("expected a frame");
    expect(encode(decoded.frame, "2.1")).toStrictEqual({ ok: true, raw: wire });
    expect(decoded.frame).toStrictEqual([3, "1", { status: "Accepted", interval: 300 }]);
    expect(encode([3, "1", { status: "Accepted", interval: 300 }], "2.1")).toStrictEqual({
      ok: true,
      raw: '[3,"1",{"status":"Accepted","interval":300}]',
    });
  });
});
