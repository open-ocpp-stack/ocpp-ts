// The session of a CSMS on one end of a memory link, whose other end is a client
// that is no endpoint of the SDK: it writes and reads raw text (#498).
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { call, createCsms, createStation, onCall, onEvent } from "../src/index.js";
import type { EndpointEvent, IdGenerator } from "../src/index.js";
import type * as Engine from "../src/rpc/engine.js";
import { createVirtualTime } from "../src/testing/index.js";
import { acceptMemory, connectMemory, createMemoryLink } from "../src/transports/memory.js";
import type { MemoryLink } from "../src/transports/memory.js";
import { profile, rulesOf } from "./compatibility-offer.js";
import {
  accepted,
  boot,
  countingIds,
  offer16,
  offer201,
  offer21,
  untyped,
  unwrap,
} from "./session-peer.js";

// No shipped transport throws on opening: the engine does here, when told to.
const failing = vi.hoisted(() => ({ error: undefined as Error | undefined }));
vi.mock("../src/rpc/engine.js", async (importOriginal) => {
  const original = await importOriginal<typeof Engine>();
  return {
    ...original,
    createEngine(options: Parameters<typeof original.createEngine>[0]) {
      if (failing.error) throw failing.error;
      return original.createEngine(options);
    },
  };
});

afterEach(() => {
  failing.error = undefined;
});

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const bootCall = (id = "s1") => JSON.stringify([2, id, "BootNotification", boot]);
const reused = new TypeError("Sessions were already opened on the link");

/** The client of the caller, on `link.station`: what it read, and its end. */
function rawStation(link: MemoryLink) {
  const read: unknown[] = [];
  const ends: unknown[] = [];
  link.station.subscribe({
    message: (raw) => void read.push(JSON.parse(raw)),
    closed: (cause) => void ends.push(cause),
  });
  return { read, ends };
}

/** A CSMS of `offer16` unless given ids, and what it is told. */
function csmsOf(ids: IdGenerator = countingIds()) {
  const { clock, scheduler } = createVirtualTime();
  const csms = createCsms({ offers: [offer16, offer201], ids, clock, scheduler });
  const told: EndpointEvent[] = [];
  onEvent(csms, "session-opened", (event) => void told.push(event));
  onEvent(csms, "session-ended", (event) => void told.push(event));
  return { csms, told };
}

describe("acceptMemory", () => {
  it("answers the CALLs of a raw client, and calls it", async () => {
    const link = createMemoryLink();
    const { read } = rawStation(link);
    const session = unwrap(
      acceptMemory(csmsOf().csms, link, { version: "1.6", identity: "CP001" }),
    );
    onCall(session, "BootNotification", () => accepted);

    await link.station.write(bootCall());
    await settle();
    expect(read.splice(0)).toStrictEqual([[3, "s1", accepted]]);

    const reset = call(session, "Reset", { type: "Soft" });
    await settle();
    // The first id is that of the connection.
    expect(read).toStrictEqual([[2, "2", "Reset", { type: "Soft" }]]);
    await link.station.write('[3,"2",{"status":"Accepted"}]');
    expect(await reset).toStrictEqual({ ok: true, value: { status: "Accepted" } });
  });

  it("reads what the client wrote before it, with the handlers registered at once", async () => {
    const link = createMemoryLink();
    const { read } = rawStation(link);
    await link.station.write(bootCall("early"));
    await link.station.write("not JSON");
    await settle();

    const session = unwrap(
      acceptMemory(csmsOf().csms, link, { version: "1.6", identity: "CP001" }),
    );
    const refused: unknown[] = [];
    onEvent(session, "refused-frame", (event) => void refused.push(event));
    onCall(session, "BootNotification", () => accepted);
    await settle();
    expect(read).toContainEqual([3, "early", accepted]);
    expect(refused).toHaveLength(1);
  });

  it("speaks the version named, whatever the order of the offers", async () => {
    const link = createMemoryLink();
    const { read } = rawStation(link);
    const session = unwrap(
      acceptMemory(csmsOf().csms, link, { version: "2.0.1", identity: "CP001" }),
    );
    expect(session.version).toBe("2.0.1");
    onCall(session, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
    await link.station.write('[2,"h","Heartbeat",{}]');
    await settle();
    expect(read).toStrictEqual([[3, "h", { currentTime: "2026-01-01T00:00:00Z" }]]);
  });

  it("gives no-common-offer for a version not offered, and leaves the link free", () => {
    const link = createMemoryLink();
    const { csms, told } = csmsOf();
    expect(untyped(acceptMemory, csms, link, { version: "2.1", identity: "CP001" })).toStrictEqual({
      ok: false,
      error: { kind: "no-common-offer", station: ["2.1"], csms: ["1.6", "2.0.1"] },
    });
    expect(link.connected).toBe(true);
    // The first id: the refusal drew none.
    unwrap(acceptMemory(csms, link, { version: "1.6", identity: "CP001" }));
    expect(told).toMatchObject([{ type: "session-opened", connectionId: "1" }]);
  });

  it.each(["1.7", "ocpp1.6", undefined, null, 1.6])(
    "refuses the version %o with a TypeError",
    (version) => {
      const link = createMemoryLink();
      const { csms } = csmsOf();
      expect(() => untyped(acceptMemory, csms, link, { version, identity: "CP001" })).toThrow(
        new TypeError("The version of a connection is OCPP 1.2, 1.5, 1.6, 2.0.1 or 2.1"),
      );
      expect(acceptMemory(csms, link, { version: "1.6", identity: "CP001" }).ok).toBe(true);
    },
  );

  it("refuses what connectMemory refuses, and leaves the link free", () => {
    const link = createMemoryLink();
    const { csms, told } = csmsOf();
    const accept = (options: object, endpoint: unknown = csms, on: unknown = link) =>
      untyped(acceptMemory, endpoint, on, { version: "1.6", identity: "CP001", ...options });
    expect(() => accept({}, createStation({ offers: [offer16] }))).toThrow("createCsms created");
    expect(() => accept({ identity: "" })).toThrow("The station identity");
    // No default: two stations would share one.
    expect(() => accept({ identity: undefined })).toThrow("The station identity");
    expect(() => accept({ identityCase: "upper" })).toThrow("The identityCase");
    expect(() => accept({ compatibility: { mode: "maybe", profiles: [] } })).toThrow("mode");
    // Of another version: refused once the offer is known.
    const boots = rulesOf("incoming-request", "BootNotification");
    const other = profile("2.0.1", [boots.removeNull("/reason")]);
    expect(() => accept({ compatibility: { mode: "apply", profiles: [other] } })).toThrow("1.6");
    expect(() => accept({}, csms, { ...link })).toThrow("createMemoryLink created");
    expect(told).toStrictEqual([]);
    expect(accept({})).toMatchObject({ ok: true });
  });

  it("takes the compatibility of the connection in place of that of the offer", async () => {
    const boots = rulesOf("incoming-request", "BootNotification");
    const lenient = profile("1.6", [boots.removeNull("/iccid")]);
    const { csms } = csmsOf();
    const bootWithNull = JSON.stringify([2, "s1", "BootNotification", { ...boot, iccid: null }]);
    const answers: unknown[] = [];
    for (const options of [
      {},
      { compatibility: { mode: "apply", profiles: [lenient] } },
    ] as const) {
      const link = createMemoryLink();
      const { read } = rawStation(link);
      const session = unwrap(
        acceptMemory(csms, link, { version: "1.6", identity: "CP001", ...options }),
      );
      onCall(session, "BootNotification", () => accepted);
      await link.station.write(bootWithNull);
      await settle();
      answers.push(...read);
    }
    expect(answers).toStrictEqual([
      [4, "s1", "TypeConstraintViolation", "", {}],
      [3, "s1", accepted],
    ]);
  });

  it("tells two stations of one CSMS apart, in its events and to its handlers", async () => {
    // Each station would skip the "m" of the other if they shared a history.
    const given = ["c1", "c2", "m", "m"];
    const { csms, told } = csmsOf({ next: () => given.shift() ?? "spare" });
    const handled: unknown[] = [];
    const stations = ["CP001", "CP002"].map((identity) => {
      const link = createMemoryLink();
      const { read } = rawStation(link);
      const session = unwrap(acceptMemory(csms, link, { version: "1.6", identity }));
      onCall(session, "BootNotification", ({ chargePointModel }, context) => {
        handled.push([chargePointModel, context.connection.identity]);
        return accepted;
      });
      return { identity, link, read, session };
    });
    expect(told).toMatchObject([
      { type: "session-opened", identity: "CP001", connectionId: "c1" },
      { type: "session-opened", identity: "CP002", connectionId: "c2" },
    ]);

    // Each client says who it is, under the same message id.
    for (const { identity, link, session } of stations) {
      const payload = { ...boot, chargePointModel: identity };
      await link.station.write(JSON.stringify([2, "s1", "BootNotification", payload]));
      void call(session, "ClearCache", {});
      await settle();
    }
    expect(handled).toStrictEqual([
      ["CP001", "CP001"],
      ["CP002", "CP002"],
    ]);
    for (const { read } of stations) {
      expect(read).toHaveLength(2);
      expect(read).toContainEqual([3, "s1", accepted]);
      expect(read).toContainEqual([2, "m", "ClearCache", {}]);
    }

    stations[0]?.link.station.close();
    await settle();
    expect(told.slice(2)).toMatchObject([
      { type: "session-ended", identity: "CP001", connectionId: "c1" },
    ]);
  });

  it("claims the link, for connectMemory too, and is refused one that has sessions", () => {
    const { csms } = csmsOf();
    const station = createStation({ offers: [offer16] });
    const link = createMemoryLink();
    unwrap(acceptMemory(csms, link, { version: "1.6", identity: "CP001" }));
    expect(() => acceptMemory(csms, link, { version: "1.6", identity: "CP001" })).toThrow(reused);
    expect(() => connectMemory(station, csms, { link })).toThrow(reused);

    const connected = createMemoryLink();
    unwrap(connectMemory(station, csms, { link: connected }));
    connected.disconnect();
    expect(() => acceptMemory(csms, connected, { version: "1.6", identity: "CP001" })).toThrow(
      reused,
    );
  });

  it("gives a disconnected failure on a link that has ended", () => {
    const { csms, told } = csmsOf();
    const link = createMemoryLink();
    link.disconnect("gone");
    expect(acceptMemory(csms, link, { version: "1.6", identity: "CP001" })).toStrictEqual({
      ok: false,
      error: { kind: "disconnected", cause: "gone" },
    });
    expect(told).toStrictEqual([]);
  });

  it.each([
    ["local", (link: MemoryLink) => link.csms.close()],
    ["peer", (link: MemoryLink) => link.station.close()],
    ["network", (link: MemoryLink) => link.disconnect()],
  ] as const)("ends with the initiator %s", async (initiator, end) => {
    const { csms, told } = csmsOf();
    const link = createMemoryLink();
    const { ends } = rawStation(link);
    const session = unwrap(acceptMemory(csms, link, { version: "1.6", identity: "CP001" }));
    const pending = call(session, "Reset", { type: "Soft" });
    await settle();
    end(link);
    expect(await pending).toMatchObject({ ok: false, error: { kind: "outcome-unknown" } });
    expect(told).toMatchObject([
      { type: "session-opened", identity: "CP001", connectionId: "1" },
      { type: "session-ended", identity: "CP001", connectionId: "1", initiator },
    ]);
    expect(ends).toHaveLength(1);
  });

  it.each([
    ["insensitive", undefined, "3"],
    ["sensitive", "sensitive", "1"],
  ] as const)(
    "keys the ids given to CP1 and cp1 as identityCase says (%s)",
    async (_, identityCase, second) => {
      // The ids of the messages are "1", then "1" again: skipped when remembered.
      const given = ["c1", "1", "c2", "1", "3"];
      const { csms } = csmsOf({ next: () => given.shift() ?? "spare" });
      const sent: unknown[] = [];
      for (const identity of ["CP1", "cp1"]) {
        const link = createMemoryLink();
        const { read } = rawStation(link);
        const options = {
          version: "1.6",
          identity,
          ...(identityCase && { identityCase }),
        } as const;
        void call(unwrap(acceptMemory(csms, link, options)), "ClearCache", {});
        await settle();
        sent.push((read[0] as unknown[])[1]);
        link.disconnect();
        await settle();
      }
      expect(sent).toStrictEqual(["1", second]);
    },
  );

  it("closes the link when the session fails to open, and throws its error", async () => {
    const { csms, told } = csmsOf();
    const link = createMemoryLink();
    const { ends } = rawStation(link);
    const error = new Error("Faulty");
    failing.error = error;
    let thrown: unknown;
    try {
      acceptMemory(csms, link, { version: "1.6", identity: "CP001" });
    } catch (caught) {
      thrown = caught;
    }
    failing.error = undefined;
    await settle();
    expect(thrown).toBe(error);
    expect(told).toMatchObject([
      { type: "session-opened" },
      { type: "session-ended", initiator: "local" },
    ]);
    expect(link.connected).toBe(false);
    expect(ends).toHaveLength(1);
    expect(() => acceptMemory(csms, link, { version: "1.6", identity: "CP001" })).toThrow(reused);
  });

  it("opens OCPP 2.1 as well", () => {
    const csms = createCsms({ offers: [offer21] });
    const session = unwrap(
      acceptMemory(csms, createMemoryLink(), { version: "2.1", identity: "CP001" }),
    );
    expect([session.version, session.role]).toStrictEqual(["2.1", "csms"]);
  });
});
