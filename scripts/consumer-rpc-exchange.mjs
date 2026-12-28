// Run by each consumer of the packed package, from its public entry points
// only: a station and a CSMS exchange messages over a memory link on 1.6, 2.0.1
// and 2.1. All waiting is on the virtual time of `/testing`: nothing schedules a
// timer of the runtime or replaces its clock.
import {
  call,
  callResultError,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
  onSend,
  send,
  submit,
} from "@open-ocpp-stack/ocpp-ts/rpc";
import { noReply, sendRaw } from "@open-ocpp-stack/ocpp-ts/rpc/testing";
import { createSeededIds, createVirtualTime } from "@open-ocpp-stack/ocpp-ts/testing";
import { connectMemory, createMemoryLink } from "@open-ocpp-stack/ocpp-ts/transports/memory";
import { schemas as schemas16 } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import { schemas as schemas201 } from "@open-ocpp-stack/ocpp-ts/validation/v201";
import { schemas as schemas21 } from "@open-ocpp-stack/ocpp-ts/validation/v21";

const schemaSets = { 1.6: schemas16, "2.0.1": schemas201, 2.1: schemas21 };
const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "1" }] };

/** What a result says, without its ids or causes. */
const outcome = (result) => {
  if (result.ok) return result.value;
  const { kind, reason, code } = result.error;
  return [kind, reason ?? code].filter((part) => part !== undefined).join(" ");
};

async function exchange(version) {
  const time = createVirtualTime({ start: new Date("2026-01-01T00:00:00Z") });
  const offer = defineOffer({ version, binding: "json", schemas: schemaSets[version] });
  const endpoint = (create, seed) =>
    create({
      offers: [offer],
      clock: time.clock,
      scheduler: time.scheduler,
      ids: createSeededIds(seed),
      deadlines: { responseMs: 1_000 },
    });
  const station = endpoint(createStation, 1);
  const csms = endpoint(createCsms, 2);
  const legacy = version === "1.6";
  const reset = { type: legacy ? "Soft" : "Immediate" };
  const events = [];
  // The next frames of each side meet these faults, in order.
  const faults = { station: [], csms: [] };

  function open() {
    const link = createMemoryLink({
      scheduler: time.scheduler,
      intercept: ({ from }) => faults[from].shift() ?? { kind: "deliver" },
    });
    const connection = connectMemory(station, csms, { link });
    if (!connection.ok) throw new Error(connection.error.kind);
    const sessions = connection.value;
    onCall(sessions.csms, "Heartbeat", () => ({ currentTime: time.clock.date().toISOString() }));
    onCall(sessions.station, "Reset", () => ({ status: "Accepted" }));
    for (const side of ["station", "csms"]) {
      onEvent(sessions[side], "late-response", ({ reply, action }) =>
        events.push([time.clock.now(), side, "late-response", reply, action].join(" ")),
      );
    }
    return { link, ...sessions };
  }

  const first = open();
  const heartbeat = (session) => call(session, "Heartbeat", {});
  const result = {};

  // Both directions at once, and two CALLs of the station: one in flight, one queued.
  result.concurrent = (
    await Promise.all([
      heartbeat(first.station),
      heartbeat(first.station),
      call(first.csms, "Reset", reset),
    ])
  ).map(outcome);

  // An abort while queued: the CALL is never written.
  const controller = new AbortController();
  const ahead = submit(first.station, "Heartbeat", {});
  const aborted = submit(first.station, "Heartbeat", {}, { signal: controller.signal });
  controller.abort("stop");
  result.aborted = [ahead, aborted].map(({ state }) => state);
  result.abortedOutcomes = (await Promise.all([ahead.outcome, aborted.outcome])).map(outcome);

  // A reply delayed past the response deadline, which then arrives late.
  faults.csms.push({ kind: "delay", ms: 1_500 });
  const slow = submit(first.station, "Heartbeat", {});
  await time.advance(1_000);
  result.timeout = outcome(await slow.outcome);
  await time.advance(500);

  // A reply that the link delivers twice.
  faults.station.push({ kind: "duplicate" });
  result.duplicated = outcome(await call(first.csms, "Reset", reset));
  await time.advance(0);

  // More CALLs than the 16 places of the handlers, all left unanswered but the last,
  // which the station answers with a text of its own.
  const withheld = [];
  let answersItself = false;
  const forget = onCall(first.station, "ClearCache", async (_, { afterReply, messageId }) => {
    afterReply(({ kind }) => void withheld.push(kind));
    if (answersItself) {
      await sendRaw(first.station, JSON.stringify([3, messageId, { status: "Rejected" }]));
    }
    return noReply();
  });
  const ignored = [];
  for (let index = 0; index < 17; index += 1) {
    const { outcome: unanswered } = submit(first.csms, "ClearCache", {});
    await time.advance(1_000);
    ignored.push(outcome(await unanswered));
  }
  answersItself = true;
  const raw = outcome(await call(first.csms, "ClearCache", {}));
  await time.advance(0);
  result.noReply = { ignored: [...new Set(ignored)], withheld: withheld.length, raw };
  forget();

  if (version === "2.1") {
    const received = [];
    onSend(first.csms, "NotifyPeriodicEventStream", ({ data }) => void received.push(data));
    const sent = await send(first.station, "NotifyPeriodicEventStream", stream);
    await time.advance(0);
    result.send = { taken: sent.ok && sent.value.taken, received };

    const refused = [];
    onEvent(
      first.csms,
      "call-result-error",
      ({ action, code }) => void refused.push([action, code]),
    );
    const answered = submit(first.station, "Heartbeat", {});
    await answered.outcome;
    const receipt = await callResultError(first.station, answered.messageId, "FormatViolation");
    await time.advance(0);
    result.callResultError = {
      receipt: receipt.ok
        ? { taken: receipt.value.taken, replaced: receipt.value.replaced }
        : outcome(receipt),
      refused,
    };
  } else {
    // Untyped here: these calls do not compile on these editions.
    result.send = outcome(await send(first.station, "NotifyPeriodicEventStream", stream));
    const answered = submit(first.station, "Heartbeat", {});
    await answered.outcome;
    result.callResultError = outcome(
      await callResultError(first.station, answered.messageId, "FormatViolation"),
    );
  }

  // The end of the link settles the CALL in flight, then a new link reconnects.
  faults.csms.push({ kind: "drop" });
  const lost = submit(first.station, "Heartbeat", {});
  await time.advance(0);
  first.link.disconnect(new Error("cable cut"));
  result.disconnected = [outcome(await lost.outcome), outcome(await heartbeat(first.station))];
  const second = open();
  result.reconnected = [
    outcome(await heartbeat(second.station)),
    outcome(await call(second.csms, "Reset", reset)),
  ];
  result.events = events;
  result.pending = time.pending;
  return [version, result];
}

const versions = ["1.6", "2.0.1", "2.1"];
const results = [];
for (const version of versions) results.push(await exchange(version));
console.log(JSON.stringify(Object.fromEntries(results)));
