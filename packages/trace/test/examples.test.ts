// The traces that the example applications write are valid, and tell the
// conversation: each response is correlated, on OCPP-J and on SOAP.

import { describe, expect, it } from "vite-plus/test";

import { run as runCsms } from "../../../examples/trace-csms.js";
import { run as runSoap } from "../../../examples/trace-soap.js";
import type { TraceRecord } from "../src/index.js";
import { consumerView } from "./support/consumer-view.js";
import { readRecord, recordOf } from "./support/fidelity.js";

async function traceOf(run: typeof runCsms): Promise<TraceRecord[]> {
  const lines: string[] = [];
  await run((line) => void lines.push(line));
  return lines.map((line) => {
    expect(line).toMatch(/^[^\n]+\n$/);
    return recordOf({ ok: true, record: readRecord(line) });
  });
}

describe("the trace of an example application", () => {
  it("is conformant for a CSMS over OCPP-J, without content", async () => {
    const records = await traceOf(runCsms);
    expect(consumerView(records)).toMatchObject({
      counts: { records: 6, calls: 3, callResults: 2, callErrors: 1 },
      records: [
        { action: "BootNotification" },
        { action: "BootNotification", correlatesWith: 0 },
        { action: "Authorize" },
        { action: "Authorize", correlatesWith: 2 },
        { action: "Reset" },
        { action: "Reset", correlatesWith: 4 },
      ],
      unansweredCalls: [],
      orphanResponses: [],
    });
    expect(records.map(({ direction }) => direction)).toEqual([
      "cp-to-csms",
      "csms-to-cp",
      "cp-to-csms",
      "csms-to-cp",
      "csms-to-cp",
      "cp-to-csms",
    ]);
    expect(JSON.stringify(records)).not.toMatch(/TAG-1|Example|"raw"|"payload"/);
  });

  it("is conformant for a CSMS over SOAP, with the envelopes", async () => {
    const records = await traceOf(runSoap);
    expect(consumerView(records)).toMatchObject({
      records: [
        { action: "BootNotification" },
        { action: "BootNotification", correlatesWith: 0 },
        { action: "Heartbeat" },
        { action: "Heartbeat", correlatesWith: 2 },
      ],
      unansweredCalls: [],
      orphanResponses: [],
    });
    expect(records[0]).toMatchObject({
      transport: "soap",
      payload: { chargePointVendor: "Example", chargePointModel: "Simulator" },
    });
    for (const { raw, messageId } of records) expect(raw).toContain(`>${messageId}<`);
    expect(records[3]).toMatchObject({ messageType: "CALLERROR", error: { code: "NotSupported" } });
  });
});
