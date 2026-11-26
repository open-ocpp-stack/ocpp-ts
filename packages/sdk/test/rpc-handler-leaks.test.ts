import { describe, expect, it } from "vite-plus/test";
import { onEvent, rejectCall } from "../src/index.js";
import type { InboundOutcome } from "../src/index.js";
import { error, openHandlers, sides, stream, streamed } from "./handler-peer.js";
import { watchRejections } from "./rpc-integration-pair.js";

watchRejections();

const send = [6, "s-1", stream, streamed] as const;
const rounds = Array.from({ length: 1000 }, (_, n) => n);

// That of onCalls is in rpc-on-calls.test.ts.
describe("1,000 registrations and removals leave nothing behind", () => {
  it.each(sides)("of onCall, on %s at a %s", async (version, role) => {
    const { receive, frame, handle, written, response } = openHandlers(version, role);
    let ran = 0;
    const handler = () => {
      ran += 1;
      return response;
    };
    const removals = rounds.map(() => {
      const remove = handle(handler);
      remove();
      return remove;
    });
    await receive(frame());
    expect([ran, written()]).toEqual([0, [error("NotSupported")]]);
    handle(handler);
    for (const remove of removals) remove();
    await receive(frame());
    expect([ran, written().slice(1)]).toEqual([1, [[3, "a-1", response]]]);
  });

  it("of onSend", async () => {
    const { receive, handleSend, raws, faults } = openHandlers("2.1", "csms");
    let ran = 0;
    const handler = () => void ran++;
    const removals = rounds.map(() => {
      const remove = handleSend(handler) as () => void;
      remove();
      return remove;
    });
    await receive(send);
    expect(ran).toBe(0);
    handleSend(handler);
    for (const remove of removals) remove();
    await receive(send);
    expect([ran, raws, faults]).toEqual([1, [], []]);
  });

  it.each(sides)("of onEvent, on %s at a %s", async (version, role) => {
    const { session, receive, frame } = openHandlers(version, role);
    let heard = 0;
    const listener = () => void heard++;
    const removals = rounds.map(() => {
      const remove = onEvent(session, "frame", listener);
      remove();
      return remove;
    });
    await receive(frame());
    expect(heard).toBe(0);
    onEvent(session, "frame", listener);
    for (const remove of removals) remove();
    await receive(frame());
    // The CALL and its answer.
    expect(heard).toBe(2);
  });
});

describe.each(sides)("the deadlines of 1,000 messages on %s at a %s", (version, role) => {
  it.each<[string, (response: object) => unknown, string | undefined]>([
    ["are answered", (response) => response, undefined],
    ["are answered later", async (response) => response, undefined],
    ["are rejected", () => rejectCall("SecurityError"), "SecurityError"],
    ["have an invalid response", () => ({ wrong: 1 }), "InternalError"],
    ["have a handler that throws", () => Promise.reject(new Error("handler")), "InternalError"],
  ])("are canceled when they %s", async (_, run, code) => {
    const { receive, frame, handle, time, written, response } = openHandlers(version, role);
    handle(() => run(response));
    const ids = rounds.map((n) => `c-${n}`);
    for (const id of ids) await receive(frame(id));
    expect(written()).toEqual(
      ids.map((id) => (code === undefined ? [3, id, response] : error(code, id))),
    );
    expect(time.pending).toBe(0);
  });

  it("are canceled when middleware fails", async () => {
    const { receive, frame, handle, time, raws, response } = openHandlers(version, role, {
      middleware: [
        async (_: never, next: () => Promise<InboundOutcome>) => {
          await next();
          throw new Error("middleware");
        },
      ],
    });
    handle(() => response);
    for (const n of rounds) await receive(frame(`c-${n}`));
    expect([raws.length, time.pending]).toEqual([1000, 0]);
  });

  it("exist for what is admitted only", async () => {
    const { receive, frame, handle, time, raws } = openHandlers(version, role, {
      handlers: { maxInFlight: 1 },
    });
    handle(() => new Promise(() => {}));
    for (const n of rounds) await receive(frame(`c-${n}`));
    expect([raws.length, time.pending]).toEqual([999, 1]);
    await time.advance(30_000);
    expect([raws.length, time.pending]).toEqual([1000, 0]);
  });
});

it("the deadlines of 1,000 SENDs are canceled, handled or not", async () => {
  const { receive, handleSend, time, raws, faults } = openHandlers("2.1", "csms");
  let ran = 0;
  handleSend(() => {
    if (++ran % 2) throw new Error("handler");
  });
  for (const n of rounds) await receive([6, `s-${n}`, stream, streamed]);
  expect([ran, raws, faults.length, time.pending]).toEqual([1000, [], 500, 0]);
});
