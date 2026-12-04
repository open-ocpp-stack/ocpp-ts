// A session of connectMemory that fails to open (#253): every session-opened
// has its session-ended, and the error reaches the caller.
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createCsms, createStation } from "../src/index.js";
import type { EndpointEvent, Role } from "../src/index.js";
import type * as Engine from "../src/rpc/engine.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { NotTransmittedError } from "../src/rpc/index.js";
import { linkInternals } from "../src/transports/memory-link.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import { offer16 } from "./session-peer.js";

// No shipped transport throws on opening: the engine of one role does here.
const failing = vi.hoisted(() => ({ role: undefined as string | undefined, error: new Error() }));
vi.mock("../src/rpc/engine.js", async (importOriginal) => {
  const original = await importOriginal<typeof Engine>();
  return {
    ...original,
    createEngine(options: Parameters<typeof original.createEngine>[0]) {
      if (options.scope.role === failing.role) throw failing.error;
      return original.createEngine(options);
    },
  };
});

afterEach(() => {
  failing.role = undefined;
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Both endpoints, with what each is told. */
function endpoints() {
  const station = createStation({ offers: [offer16] });
  const csms = createCsms({ offers: [offer16] });
  const told: Record<Role, EndpointEvent[]> = { station: [], csms: [] };
  endpointInternals(station, "station").events.on((event) => told.station.push(event));
  endpointInternals(csms, "csms").events.on((event) => told.csms.push(event));
  return { station, csms, told };
}

/** Opens sessions on `link`, failing that of `role`, and gives what it threw. */
function failOpen(role: Role, link = createMemoryLink()) {
  const { station, csms, told } = endpoints();
  const error = new Error("Faulty");
  failing.role = role;
  failing.error = error;
  let thrown: unknown;
  try {
    connectMemory(station, csms, { link });
  } catch (caught) {
    thrown = caught;
  }
  return { error, thrown, told, link };
}

describe("a session of connectMemory that fails to open", () => {
  it("ends the station session too when it is that of the CSMS, which closes the link", async () => {
    const { error, thrown, told, link } = failOpen("csms");
    await settle();

    // The same error, not a copy or a wrapper.
    expect(thrown).toBe(error);
    expect(told.csms.map(({ type }) => type)).toStrictEqual(["session-opened", "session-ended"]);
    expect(told.csms[1]).toMatchObject({ initiator: "local" });
    // Ended by the CSMS side, which closed the link: the peer, for the station.
    expect(told.station.map(({ type }) => type)).toStrictEqual(["session-opened", "session-ended"]);
    expect(told.station[1]).toMatchObject({ initiator: "peer" });
    expect(link.connected).toBe(false);
  });

  it("opens no CSMS session when it is that of the station, which closes the link", async () => {
    const { error, thrown, told, link } = failOpen("station");
    await settle();

    expect(thrown).toBe(error);
    expect(told.station.map(({ type }) => type)).toStrictEqual(["session-opened", "session-ended"]);
    expect(told.station[1]).toMatchObject({ initiator: "local" });
    expect(told.csms).toStrictEqual([]);
    expect(link.connected).toBe(false);
    expect(linkInternals(link).ended()).toMatchObject({ by: "station" });
    // A later write finds the link disconnected.
    await expect(link.csms.write("[]")).rejects.toBeInstanceOf(NotTransmittedError);
  });

  it("throws the error of the station session, not that of closing the link", () => {
    // Closing the link cancels the task of a delayed frame, which throws here.
    const link = createMemoryLink({
      scheduler: {
        schedule: () => () => {
          throw new Error("Cancel failed");
        },
      },
      intercept: () => ({ kind: "delay", ms: 1 }),
    });
    void link.station.write("[]");
    const { error, thrown } = failOpen("station", link);

    expect(thrown).toBe(error);
    expect(link.connected).toBe(false);
  });

  it("throws the error of the CSMS session, not that of closing the link", () => {
    // Closing the link cancels the task of a delayed frame, which throws here.
    const link = createMemoryLink({
      scheduler: {
        schedule: () => () => {
          throw new Error("Cancel failed");
        },
      },
      intercept: () => ({ kind: "delay", ms: 1 }),
    });
    void link.csms.write("[]");
    const { error, thrown } = failOpen("csms", link);

    expect(thrown).toBe(error);
    expect(link.connected).toBe(false);
  });

  it("leaves the link claimed, as any link that sessions were opened on", () => {
    const { link } = failOpen("csms");
    failing.role = undefined;
    const { station, csms } = endpoints();

    expect(() => connectMemory(station, csms, { link })).toThrow(
      "Sessions were already opened on the link",
    );
  });
});
