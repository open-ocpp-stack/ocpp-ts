// The correlation of the relay sample of docs/wire-inspection.md (#415), whose output
// doc-samples.test.ts checks.
import { beforeAll, describe, expect, it, vi } from "vite-plus/test";
import type * as Sample from "./samples/passive-validation.js";
import { createWireInspector } from "../src/index.js";

let createChecker: typeof Sample.createChecker;
beforeAll(async () => {
  const log = vi.spyOn(console, "log").mockReturnValue();
  ({ createChecker } = await import("./samples/passive-validation.js"));
  log.mockRestore();
});

function conversation() {
  const problems: string[] = [];
  const inspector = createWireInspector({
    capture: "decoded",
    onObservation: createChecker((...problem) => void problems.push(problem.join(" "))),
  });
  const observe = (direction: "station-to-csms" | "csms-to-station") => (raw: string) => {
    // SEND and CALLRESULTERROR are frames of 2.1 only: the checker sees them accepted.
    inspector.observe(raw, { direction, version: /^\[[56]/.test(raw) ? "2.1" : "1.6" });
  };
  return { problems, station: observe("station-to-csms"), csms: observe("csms-to-station") };
}
const heartbeat = '[2,"1","Heartbeat",{}]';
const invalidResult = '[3,"1",{}]';
const invalid = 'Heartbeat response OccurenceConstraintViolation "" lacks currentTime';

describe("the correlation of the relay sample", () => {
  it("ends a CALL with its CALLERROR", () => {
    const { problems, station, csms } = conversation();
    station(heartbeat);
    csms('[4,"1","InternalError","",{}]');
    csms(invalidResult);
    expect(problems).toEqual([]);
  });

  it("keeps two conversations that share an id apart", () => {
    const [primary, mirror] = [conversation(), conversation()];
    for (const { station } of [primary, mirror]) station(heartbeat);
    primary.csms('[4,"1","InternalError","",{}]');
    mirror.csms(invalidResult);
    expect(primary.problems).toEqual([]);
    expect(mirror.problems).toEqual([invalid]);
  });

  it.each([
    ["a SEND", '[6,"1","NotifyPeriodicEventStream",{}]'],
    ["a CALLRESULTERROR", '[5,"1","ProtocolError","",{}]'],
  ])("does not end a CALL with %s of the same id", (_label, frame) => {
    const { problems, station, csms } = conversation();
    station(heartbeat);
    csms(frame);
    csms(invalidResult);
    expect(problems).toEqual([invalid]);
  });

  it("does not end a CALL with a reply of its own sender", () => {
    const { problems, station, csms } = conversation();
    station(heartbeat);
    station('[4,"1","InternalError","",{}]');
    csms(invalidResult);
    expect(problems).toEqual([invalid]);
  });
});
