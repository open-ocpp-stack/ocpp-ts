import { describe, expect, it } from "vite-plus/test";
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
  send,
  submit,
} from "../src/index.js";
import type { IdGenerator, Version } from "../src/index.js";
import { endpointInternals, offerInternals } from "../src/rpc/endpoint.js";
import { createSeededIds } from "../src/testing/index.js";
import { authorizeAction, defineAction } from "../src/validation/index.js";
import { schemas as schemas12 } from "../src/validation/v12.js";
import { schemas as schemas15 } from "../src/validation/v15.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import {
  countingIds,
  forgeries,
  offer16,
  offer201,
  offer21,
  openPeer,
  untyped,
  unwrap,
} from "./session-peer.js";

const boot = { chargePointVendor: "Example", chargePointModel: "A" };
const accepted = { status: "Accepted", currentTime: "2026-01-01T00:00:00Z", interval: 60 } as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const vendorAction = (action = "VendorPing") =>
  defineAction({
    action,
    request: { $schema: "http://json-schema.org/draft-04/schema#", type: "object" },
    response: { $schema: "http://json-schema.org/draft-04/schema#", type: "object" },
    routes: [{ sender: "csms", receiver: "station" }],
  });

describe("defineOffer", () => {
  it("gives a frozen value that only shows its profile", () => {
    expect(Object.isFrozen(offer16)).toBe(true);
    expect(Reflect.ownKeys(offer16)).toEqual(["version", "binding"]);
    expect(offer16).toMatchObject({ version: "1.6", binding: "json" });
  });

  it.each([
    ["OCPP 1.2 over JSON", { version: "1.2", binding: "json", schemas: schemas12 }],
    ["OCPP 1.2 over SOAP", { version: "1.2", binding: "soap", schemas: schemas12 }],
    ["OCPP 1.5 over JSON", { version: "1.5", binding: "json", schemas: schemas15 }],
    ["OCPP 1.5 over SOAP", { version: "1.5", binding: "soap", schemas: schemas15 }],
    ["an unknown version", { version: "3.0", binding: "json", schemas: schemas16 }],
    ["an inherited name", { version: "toString", binding: "json", schemas: schemas16 }],
    ["no version", { binding: "json", schemas: schemas16 }],
    ["SOAP", { version: "1.6", binding: "soap", schemas: schemas16 }],
    ["no binding", { version: "1.6", schemas: schemas16 }],
    ["the schemas of another version", { version: "1.6", binding: "json", schemas: schemas201 }],
    ["no schemas", { version: "1.6", binding: "json" }],
    [
      "schemas without responses",
      { version: "1.6", binding: "json", schemas: { version: "1.6", request: {}, send: {} } },
    ],
    [
      "schemas with a list of requests",
      {
        version: "1.6",
        binding: "json",
        schemas: { version: "1.6", request: [], response: {}, send: {} },
      },
    ],
    ["no options", undefined],
  ])("refuses %s", (_, options) => {
    expect(() => untyped(defineOffer, options)).toThrow(TypeError);
  });

  it.each([
    ["null", null],
    ["a string", "actions"],
    ["a list", []],
    ["actions that are not a list", { actions: {} }],
    ["a malformed action", { actions: [{ action: "VendorPing" }] }],
    ["an action registered twice", { actions: [vendorAction(), vendorAction()] }],
    ["an action of the catalog", { actions: [vendorAction("Reset")] }],
    ["a function", { actions: [{ ...vendorAction(), extra: () => {} }] }],
    ["CustomData on 1.6", { customData: [] }],
  ])("refuses extensions that are %s", (_, extensions) => {
    expect(() =>
      untyped(defineOffer, { version: "1.6", binding: "json", schemas: schemas16, extensions }),
    ).toThrow(TypeError);
  });

  it("validates and authorizes with the extensions it was given, whatever becomes of them", () => {
    const request: Record<string, unknown> = {
      $schema: "http://json-schema.org/draft-04/schema#",
      type: "object",
      required: ["token"],
    };
    const routes = [{ sender: "csms", receiver: "station" }];
    const actions = [{ ...vendorAction(), request, routes }];
    const extensions = { actions };
    const offer = untyped(defineOffer, {
      version: "1.6",
      binding: "json",
      schemas: schemas16,
      extensions,
    }) as typeof offer16;
    const internals = offerInternals(offer);
    const authorized = (action: string, sender: "station" | "csms") =>
      authorizeAction(
        {
          version: "1.6",
          action,
          frame: "call",
          sender,
          receiver: sender === "csms" ? "station" : "csms",
        },
        { extensions: internals.extensions },
      ).ok;
    const check = () => {
      expect(internals.validator.validate("VendorPing", "request", { token: 1 }).ok).toBe(true);
      expect(internals.validator.validate("VendorPing", "request", {}).ok).toBe(false);
      expect(internals.validator.validate("Other", "request", {}).ok).toBe(false);
      expect(authorized("VendorPing", "csms")).toBe(true);
      expect(authorized("VendorPing", "station")).toBe(false);
      expect(authorized("Other", "csms")).toBe(false);
    };
    check();

    delete request["required"];
    routes.push({ sender: "station", receiver: "csms" });
    actions[0]!.action = "Other";
    check();
    extensions.actions = [{ ...vendorAction("Other"), request, routes }];
    check();
    actions.length = 0;
    check();
  });

  it("reads the registries once, even when they are inherited", () => {
    let reads = 0;
    class Registries {
      get actions() {
        reads += 1;
        return reads === 1 ? [vendorAction()] : [];
      }
    }
    const offer = defineOffer({
      version: "1.6",
      binding: "json",
      schemas: schemas16,
      extensions: new Registries(),
    });
    const { validator, extensions } = offerInternals(offer);
    expect(reads).toBe(1);
    expect(validator.validate("VendorPing", "request", {}).ok).toBe(true);
    expect(extensions.actions?.map(({ action }) => action)).toEqual(["VendorPing"]);
  });

  it.each(forgeries(offer16))(
    "gives no internals to a value it did not create (%s)",
    (_, value) => {
      expect(() => untyped(offerInternals, value)).toThrow(TypeError);
    },
  );
});

describe.each([
  ["createStation", createStation, "station"],
  ["createCsms", createCsms, "csms"],
] as const)("%s", (_, create, role) => {
  it("gives a frozen value that only shows its role", () => {
    const endpoint = create({ offers: [offer16] });
    expect(Object.isFrozen(endpoint)).toBe(true);
    expect(Reflect.ownKeys(endpoint)).toEqual(["role"]);
    expect(endpoint.role).toBe(role);
  });

  it.each([
    ["no config", undefined],
    ["no offers", {}],
    ["an empty list of offers", { offers: [] }],
    ["offers that are not a list", { offers: { 0: offer16, length: 1 } }],
    ["a hole", { offers: Array(1) }],
    ["a version offered twice", { offers: [offer16, offer21, offer16] }],
    [
      "a version offered twice by distinct offers",
      {
        offers: [offer16, defineOffer({ version: "1.6", binding: "json", schemas: schemas16 })],
      },
    ],
    ["ids without next", { offers: [offer16], ids: {} }],
    ["null ids", { offers: [offer16], ids: null }],
    ["a clock without date", { offers: [offer16], clock: { now: () => 0 } }],
    ["a scheduler without schedule", { offers: [offer16], scheduler: "timers" }],
    ["null limits", { offers: [offer16], limits: null }],
    ["limits that are a list", { offers: [offer16], limits: [64] }],
    ["limits that are a number", { offers: [offer16], limits: 64 }],
    ["null deadlines", { offers: [offer16], deadlines: null }],
    ["deadlines that are a list", { offers: [offer16], deadlines: [30_000] }],
    ["deadlines that are a number", { offers: [offer16], deadlines: 30_000 }],
  ])("refuses %s", (_, config) => {
    expect(() => untyped(create, config)).toThrow(TypeError);
  });

  it.each(forgeries(offer16))("refuses a forged offer (%s)", (_, forged) => {
    expect(() => untyped(create, { offers: [forged] })).toThrow(
      new TypeError("Expected an offer that defineOffer created"),
    );
  });

  it("keeps the offers it was given, whatever becomes of the list", () => {
    const offers: [typeof offer16] = [offer16];
    const endpoint = create({ offers });
    (offers as unknown[])[0] = offer21;
    (offers as unknown[]).push(offer201);
    const internals = endpointInternals(endpoint, role);
    expect(internals.offers).toEqual([offerInternals(offer16)]);
  });

  it("keeps the ports it was given", () => {
    const ports = {
      ids: countingIds(),
      clock: { now: () => 0, date: () => new Date(0) },
      scheduler: { schedule: () => () => {} },
    };
    const endpoint = create({ offers: [offer16], ...ports });
    expect(endpointInternals(endpoint, role)).toMatchObject(ports);
  });

  it.each([
    ["a negative limit", { limits: { maxMessages: -1 } }],
    ["a limit that is not an integer", { limits: { maxBytes: 1.5 } }],
    ["a limit that is not a number", { limits: { maxMessages: "64" } }],
    ["a null limit", { limits: { maxBytes: null } }],
    ["an infinite limit", { limits: { maxBytes: Infinity } }],
    ["a negative deadline", { deadlines: { queueMs: -1 } }],
    ["a deadline that is not a number", { deadlines: { writeMs: "10" } }],
    ["a NaN deadline", { deadlines: { responseMs: Number.NaN } }],
    ["a bigint deadline", { deadlines: { totalMs: 1n } }],
  ])("refuses %s when it is created", (_, options) => {
    expect(() => untyped(create, { offers: [offer16], ...options })).toThrow(RangeError);
  });

  it("has default limits and deadlines, each on its own", () => {
    const limits = { maxMessages: 64, maxBytes: 2 ** 20 };
    const deadlines = { queueMs: 60_000, writeMs: 10_000, responseMs: 30_000, totalMs: null };
    const bare = create({ offers: [offer16] });
    expect(endpointInternals(bare, role)).toMatchObject({ limits, deadlines });
    const given = create({
      offers: [offer16],
      limits: { maxMessages: 0 },
      deadlines: { queueMs: null, totalMs: 5, writeMs: undefined },
    });
    expect(endpointInternals(given, role)).toMatchObject({
      limits: { ...limits, maxMessages: 0 },
      deadlines: { ...deadlines, queueMs: null, totalMs: 5 },
    });
  });

  it("reads its limits and deadlines once, when it is created", () => {
    const limits = { maxMessages: 1, maxBytes: 2 };
    const deadlines = { queueMs: 1, writeMs: 2, responseMs: 3, totalMs: 4 };
    const expected = { limits: { ...limits }, deadlines: { ...deadlines } };
    const reads: string[] = [];
    const counted = <T extends object>(values: T): T =>
      new Proxy(values, {
        get(target, key, receiver): unknown {
          reads.push(String(key));
          return Reflect.get(target, key, receiver);
        },
      });
    const options = counted({
      offers: [offer16] as const,
      limits: counted(limits),
      deadlines: counted(deadlines),
    });
    const endpoint = create(options);
    const names = ["limits", "deadlines", ...Object.keys(limits), ...Object.keys(deadlines)];
    expect(names.map((name) => reads.filter((read) => read === name).length)).toEqual(
      names.map(() => 1),
    );
    Object.assign(limits, { maxMessages: -1, maxBytes: -1 });
    Object.assign(deadlines, { queueMs: -1, writeMs: -1, responseMs: -1, totalMs: -1 });
    expect(endpointInternals(endpoint, role)).toMatchObject(expected);
  });
});

describe("connectMemory", () => {
  const versions = { "1.6": offer16, "2.0.1": offer201, "2.1": offer21 } as const;
  type Offered = readonly [keyof typeof versions, ...(keyof typeof versions)[]];
  const offersOf = ([first, ...others]: Offered) =>
    [versions[first], ...others.map((version) => versions[version])] as const;
  const connect = (station: Offered, csms: Offered) =>
    connectMemory(
      createStation({ offers: offersOf(station) }),
      createCsms({ offers: offersOf(csms) }),
    );

  it.each([
    [["1.6"], ["1.6"], "1.6"],
    [["2.1", "1.6"], ["1.6", "2.1"], "2.1"],
    [["1.6", "2.1"], ["2.1", "1.6"], "1.6"],
    [["2.0.1", "2.1", "1.6"], ["1.6", "2.1"], "2.1"],
    [["2.0.1", "1.6"], ["1.6"], "1.6"],
  ] as const)(
    "station %j, CSMS %j: selects %s, in the order of the station",
    (station, csms, v) => {
      const sessions = unwrap(connect(station, csms));
      expect(sessions.station).toMatchObject({ version: v, binding: "json", role: "station" });
      expect(sessions.csms).toMatchObject({ version: v, binding: "json", role: "csms" });
      expect(Object.isFrozen(sessions)).toBe(true);
      expect(Object.isFrozen(sessions.station)).toBe(true);
    },
  );

  it("fails without a common offer, with the versions of both in preference order", () => {
    const failure = connect(["2.1", "1.6"], ["2.0.1"]);
    expect(failure).toEqual({
      ok: false,
      error: { kind: "no-common-offer", station: ["2.1", "1.6"], csms: ["2.0.1"] },
    });
  });

  it("exchanges calls on the version it selected", async () => {
    const sessions = unwrap(
      connectMemory(
        createStation({ offers: [offer21, offer16] }),
        createCsms({ offers: [offer16, offer201] }),
      ),
    );
    onCall(sessions.csms, "BootNotification", () => accepted);
    await expect(call(sessions.station, "BootNotification", boot)).resolves.toEqual({
      ok: true,
      value: accepted,
    });
  });

  const station = createStation({ offers: [offer16] });
  const csms = createCsms({ offers: [offer16] });

  it("refuses endpoints in the wrong order", () => {
    expect(() => untyped(connectMemory, csms, station)).toThrow(TypeError);
    expect(() => untyped(connectMemory, station, station)).toThrow(TypeError);
    expect(() => untyped(connectMemory, csms, csms)).toThrow(TypeError);
  });

  it.each(forgeries(station))("refuses a forged station (%s)", (_, forged) => {
    expect(() => untyped(connectMemory, forged, csms)).toThrow(
      new TypeError("Expected an endpoint that createStation created"),
    );
  });

  it.each(forgeries(csms))("refuses a forged CSMS (%s)", (_, forged) => {
    expect(() => untyped(connectMemory, station, forged)).toThrow(
      new TypeError("Expected an endpoint that createCsms created"),
    );
  });

  it.each([[""], [null], [1], [{}]])("refuses the station identity %j", (identity) => {
    expect(() => untyped(connectMemory, station, csms, { identity })).toThrow(TypeError);
    expect(() => untyped(connectMemory, station, csms, null)).toThrow(TypeError);
  });

  it("takes a station identity", () => {
    expect(connectMemory(station, csms, { identity: "CP-1" }).ok).toBe(true);
    expect(connectMemory(station, csms, {}).ok).toBe(true);
  });

  it("gives independent sessions on each connection", async () => {
    const first = unwrap(connectMemory(station, csms));
    const second = unwrap(connectMemory(station, csms));
    expect(second.station).not.toBe(first.station);
    onCall(first.csms, "BootNotification", () => accepted);
    const observed: string[] = [];
    onEvent(second.csms, "frame", ({ messageId }) => observed.push(messageId));

    await expect(call(first.station, "BootNotification", boot)).resolves.toMatchObject({
      ok: true,
    });
    expect(observed).toEqual([]);
    await expect(call(second.station, "BootNotification", boot)).resolves.toMatchObject({
      ok: false,
      error: { kind: "remote", code: "NotSupported" },
    });
  });
});

describe("message ids", () => {
  const pair = (ids: { readonly station: IdGenerator; readonly csms: IdGenerator }) => {
    const station = createStation({ offers: [offer16], ids: ids.station });
    const csms = createCsms({ offers: [offer16], ids: ids.csms });
    return () => unwrap(connectMemory(station, csms));
  };

  it("are UUIDs by default", () => {
    const { station, csms } = unwrap(
      connectMemory(createStation({ offers: [offer16] }), createCsms({ offers: [offer16] })),
    );
    const ids = [
      submit(station, "BootNotification", boot).messageId,
      submit(station, "BootNotification", boot).messageId,
      submit(csms, "Reset", { type: "Soft" }).messageId,
    ];
    for (const id of ids) expect(id).toMatch(uuid);
    expect(new Set(ids).size).toBe(3);
  });

  it("come from the generator of the endpoint that calls, over all its connections", () => {
    const connect = pair({ station: createSeededIds(1), csms: createSeededIds(2) });
    const [expectedStation, expectedCsms] = [createSeededIds(1), createSeededIds(2)];
    const connections = [connect(), connect()];
    // Each connection took its id first.
    for (const expected of [expectedStation, expectedCsms]) {
      expected.next();
      expected.next();
    }
    for (const { station, csms } of connections) {
      expect(submit(station, "BootNotification", boot).messageId).toBe(expectedStation.next());
      expect(submit(csms, "Reset", { type: "Soft" }).messageId).toBe(expectedCsms.next());
    }
  });

  it("come from the generator of the endpoint that sends a SEND", async () => {
    const { station } = unwrap(
      connectMemory(
        createStation({ offers: [offer21], ids: createSeededIds(1) }),
        createCsms({ offers: [offer21] }),
      ),
    );
    const data = [{ t: 0, v: "10" }] as const;
    const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data };
    const expected = createSeededIds(1);
    // The id of the connection.
    expected.next();
    await expect(send(station, "NotifyPeriodicEventStream", stream)).resolves.toEqual({
      ok: true,
      value: { messageId: expected.next(), written: true },
    });
  });

  it("are called on their generator, which may hold state", () => {
    class Counter implements IdGenerator {
      #last = 0;
      next(): string {
        return `counter-${++this.#last}`;
      }
    }
    const { station } = pair({ station: new Counter(), csms: new Counter() })();
    // The connection took "counter-1".
    expect(submit(station, "BootNotification", boot).messageId).toBe("counter-2");
  });
});

describe("the transport of a session", () => {
  it.each(["1.6", "2.0.1", "2.1"] as const)("may end on %s, twice, without an event", (version) => {
    const { listener, session } = openPeer(version, "csms", async () => {});
    const events: string[] = [];
    for (const type of ["frame", "receive-error"] as const) {
      onEvent(session, type, (event) => events.push(event.type));
    }
    expect(() => listener.closed(new Error("gone"))).not.toThrow();
    expect(() => listener.closed()).not.toThrow();
    expect(events).toEqual([]);
    const opened: Version = session.version;
    expect(opened).toBe(version);
  });
});
