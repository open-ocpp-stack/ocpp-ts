// What a station and a CSMS exchange, on every JSON edition.
import { describe, expect, it } from "vite-plus/test";
import { onSend, send } from "../src/index.js";
import type {
  ActionRole,
  CallAction,
  RequestOf,
  ResponseOf,
  Result,
  Role,
  SendPayloadOf,
} from "../src/index.js";
import {
  at,
  connect,
  deferred,
  editions,
  peerOf,
  watchRejections,
} from "./rpc-integration-pair.js";
import type { Deferred, Edition } from "./rpc-integration-pair.js";
import { untyped } from "./session-peer.js";

watchRejections();

interface Exchange {
  readonly from: Role;
  readonly action: string;
  readonly request: unknown;
  readonly response: unknown;
}

/** An exchange of a catalog action, with the payloads of its types. */
const exchange =
  <V extends Edition>() =>
  <R extends Role, A extends CallAction<V, R> & CallAction<V, ActionRole>>(
    from: R,
    action: A,
    request: NoInfer<RequestOf<V, A>>,
    response: NoInfer<ResponseOf<V, A>>,
  ): Exchange => ({ from, action, request, response });

/** Those of the registries of the offers. */
const registered: readonly Exchange[] = [
  { from: "csms", action: "VendorPing", request: { at }, response: { alive: true } },
  ...(["station", "csms"] as const).map((from) => ({
    from,
    action: "DataTransfer",
    request: { vendorId: "Example", messageId: "m", data: "ping" },
    response: { status: "Accepted", data: "pong" },
  })),
];

const on16 = exchange<"1.6">();
const on201 = exchange<"2.0.1">();
const on21 = exchange<"2.1">();
const idToken = { idToken: "TAG", type: "ISO14443" } as const;
const boot = { chargingStation: { model: "A", vendorName: "Example" }, reason: "PowerUp" } as const;
const booted = { status: "Accepted", currentTime: at, interval: 60 } as const;
const status = { timestamp: at, connectorStatus: "Occupied", evseId: 1, connectorId: 1 } as const;
const transaction = {
  eventType: "Started",
  timestamp: at,
  triggerReason: "Authorized",
  seqNo: 0,
  transactionInfo: { transactionId: "t-1", chargingState: "Charging" },
  evse: { id: 1, connectorId: 1 },
  idToken,
} as const;
const remoteStart = { remoteStartId: 7, idToken, evseId: 1 } as const;
const accepted = { status: "Accepted" } as const;
const authorized = { idTokenInfo: accepted } as const;

const exchanges: Readonly<Record<Edition, readonly Exchange[]>> = {
  "1.6": [
    on16(
      "station",
      "BootNotification",
      { chargePointVendor: "Example", chargePointModel: "A" },
      booted,
    ),
    on16("station", "Heartbeat", {}, { currentTime: at }),
    on16("station", "Authorize", { idTag: "TAG" }, { idTagInfo: accepted }),
    on16(
      "station",
      "StatusNotification",
      { connectorId: 1, errorCode: "NoError", status: "Charging" },
      {},
    ),
    on16(
      "station",
      "StartTransaction",
      { connectorId: 1, idTag: "TAG", meterStart: 0, timestamp: at },
      { idTagInfo: accepted, transactionId: 1 },
    ),
    on16("csms", "Reset", { type: "Soft" }, accepted),
    on16("csms", "RemoteStartTransaction", { idTag: "TAG", connectorId: 1 }, accepted),
  ],
  "2.0.1": [
    on201("station", "BootNotification", boot, booted),
    on201("station", "Heartbeat", {}, { currentTime: at }),
    on201("station", "Authorize", { idToken }, authorized),
    on201("station", "StatusNotification", status, {}),
    on201("station", "TransactionEvent", transaction, { totalCost: 1.5, ...authorized }),
    on201("csms", "Reset", { type: "OnIdle" }, accepted),
    on201("csms", "RequestStartTransaction", remoteStart, { ...accepted, transactionId: "t-1" }),
  ],
  "2.1": [
    on21("station", "BootNotification", boot, booted),
    on21("station", "Heartbeat", {}, { currentTime: at }),
    on21("station", "Authorize", { idToken }, { ...authorized, allowedEnergyTransfer: ["DC"] }),
    on21("station", "StatusNotification", status, {}),
    on21("station", "TransactionEvent", { ...transaction, evseSleep: false }, authorized),
    on21("csms", "Reset", { type: "ImmediateAndResume" }, accepted),
    on21("csms", "RequestStartTransaction", remoteStart, { ...accepted, transactionId: "t-1" }),
  ],
};

describe.each(editions)("on %s", (version) => {
  it.each([...exchanges[version], ...registered])(
    "the $from calls $action",
    async ({ from, action, request, response }) => {
      const sides = connect(version);
      const [sender, receiver] = [sides[from], sides[peerOf[from]]];
      const requests: unknown[] = [];
      receiver.handle(action, (received) => {
        requests.push(received);
        return response;
      });
      const { messageId, outcome } = sender.submit(action, request);
      await expect(outcome).resolves.toEqual({ ok: true, value: response });
      expect(requests).toEqual([request]);
      expect(sender.sent()).toEqual([[2, messageId, action, request]]);
      expect(receiver.sent()).toEqual([[3, messageId, response]]);
      expect([...sender.faults(), ...receiver.faults()]).toEqual([]);
    },
  );

  it.each([
    ["a vendor action", "VendorPing", { at: 1 }, { alive: "yes" }, { at }],
    [
      "a DataTransfer",
      "DataTransfer",
      { vendorId: "Example", messageId: "m", data: "too long" },
      { status: "Accepted", data: "other" },
      { vendorId: "Example", messageId: "m", data: "ping" },
    ],
  ])("the registry checks %s", async (_, action, badRequest, badResponse, request) => {
    const { station, csms } = connect(version);
    station.handle(action, () => badResponse);
    expect(await csms.call(action, badRequest)).toMatchObject({
      error: { kind: "invalid-payload" },
    });
    expect(csms.sent()).toEqual([]);
    expect(await csms.call(action, request)).toMatchObject({
      error: { kind: "remote", code: "InternalError" },
    });
  });

  it("calls cross, with the same id on both sides", async () => {
    const { time, station, csms } = connect(version, { station: 1, csms: 1 });
    const data = (from: string) => ({ vendorId: "Other", data: from });
    const responses: Record<string, (value: unknown) => void> = {};
    for (const side of [station, csms]) {
      side.handle("DataTransfer", (request: { readonly data: string }) => {
        return new Promise((resolve) => (responses[request.data] = resolve));
      });
    }
    const operations = [
      station.submit("DataTransfer", data("station")),
      csms.submit("DataTransfer", data("csms")),
    ];
    expect(operations[0]!.messageId).toBe(operations[1]!.messageId);
    const settled: unknown[] = [];
    for (const { outcome } of operations) void outcome.then((result) => settled.push(result));
    await time.advance(0);
    expect(Object.keys(responses).toSorted()).toEqual(["csms", "station"]);

    const answer = (data: string) => ({ status: "Accepted", data });
    responses["csms"]!(answer("to csms"));
    await time.advance(0);
    expect(settled).toEqual([{ ok: true, value: answer("to csms") }]);
    responses["station"]!(answer("to station"));
    await time.advance(0);
    expect(settled.slice(1)).toEqual([{ ok: true, value: answer("to station") }]);
    expect([...station.faults(), ...csms.faults()]).toEqual([]);
  });

  it("each of 25 concurrent calls of both sides gets its own outcome, in turn", async () => {
    const count = 25;
    const { time, ...sides } = connect(version);
    const deferreds = new Map<string, Deferred>();
    const settled: string[] = [];
    const results = new Map<string, Result<unknown, unknown>>();
    const ids: string[] = [];
    const expected = new Map<string, unknown>();
    const success = (name: string) => ({ status: "Rejected", data: name });
    const refused = (kind: string) => ({ ok: false, error: expect.objectContaining({ kind }) });
    const internal = { kind: "remote", code: "InternalError", description: "", details: {} };
    // What becomes of each call, by its position.
    const outcomes: readonly ((name: string) => unknown)[] = [
      (name) => ({ ok: true, value: success(name) }),
      () => ({ ok: false, error: internal }),
      () => ({ ok: false, error: internal }),
      () => refused("invalid-response"),
      () => refused("invalid-payload"),
    ];

    for (const role of ["station", "csms"] as const) {
      sides[role].handle("DataTransfer", ({ data }: { readonly data: string }) => {
        const response = deferred();
        deferreds.set(data, response);
        return response.promise;
      });
    }
    for (let index = 0; index < count; index += 1) {
      for (const role of ["station", "csms"] as const) {
        const name = `${role} ${index}`;
        const vendorId = index % 5 === 4 ? 4 : "Other";
        const { messageId, outcome } = sides[role].submit("DataTransfer", { vendorId, data: name });
        ids.push(messageId);
        expected.set(name, outcomes[index % 5]!(name));
        void outcome.then((result) => {
          results.set(name, result);
          settled.push(name);
        });
      }
    }
    await time.advance(0);
    expect(new Set(ids).size).toBe(2 * count);
    expect([...deferreds.keys()]).toEqual(["station 0", "csms 0"]);
    expect(settled).toHaveLength(2 * 5);

    // Two calls of the station are released for each one of the CSMS.
    const released: string[] = [];
    const indexes = Array.from({ length: count }, (_, index) => index);
    const waiting = {
      station: indexes.filter((index) => index % 5 !== 4),
      csms: indexes.filter((index) => index % 5 !== 4),
    };
    const idOf = (role: "station" | "csms", index: number | undefined) =>
      ids[2 * index! + (role === "csms" ? 1 : 0)];
    for (let step = 0; released.length < 2 * 20; step += 1) {
      const isStation = step % 3 < 2 ? waiting.station.length > 0 : waiting.csms.length === 0;
      const role = isStation ? "station" : "csms";
      const index = waiting[role].shift()!;
      const name = `${role} ${index}`;
      const response = deferreds.get(name)!;
      // At most one call of each side is in flight. No reply settles those that wait.
      const inFlight = waiting[peerOf[role]].length > 0 ? 2 : 1;
      expect(deferreds.size).toBe(released.length + inFlight);
      const [queued] = waiting[role];
      if (queued !== undefined) {
        await sides[peerOf[role]].inject([3, idOf(role, queued), success("forged")]);
      }
      expect(settled.slice(2 * 5)).toEqual(released);
      released.push(name);
      if (index % 5 === 3) {
        await sides[peerOf[role]].inject([3, idOf(role, index), { status: "nothing" }]);
        response.resolve(success(name));
      } else if (index % 5 === 2) response.resolve({ status: "secret" });
      else if (index % 5 === 1) response.reject(new Error("secret"));
      else response.resolve(success(name));
      await time.advance(0);
      expect(settled.slice(2 * 5)).toEqual(released);
    }
    expect(released.indexOf("station 23")).toBeLessThan(released.indexOf("csms 23"));
    expect(time.pending).toBe(0);
    expect(results.size).toBe(2 * count);
    expect(results).toEqual(expected);

    // Each id is also that of the CALL it names.
    for (const [offset, role] of (["station", "csms"] as const).entries()) {
      const called = sides[role].sent().filter((frame) => (frame as unknown[])[0] === 2);
      const named = called.map((frame) => {
        const [, id, , { data }] = frame as [2, string, string, { data: string }];
        return [data, id];
      });
      expect(named).toEqual(
        ids
          .filter((_, index) => index % 2 === offset)
          .map((id, index) => [`${role} ${index}`, id])
          .filter((_, index) => index % 5 !== 4),
      );
    }
  });
});

it("a 2.1 station sends a SEND, which nothing answers, between CALLs", async () => {
  const { time, station, csms } = connect("2.1");
  const action = "NotifyPeriodicEventStream";
  const payload = {
    id: 3,
    pending: 0,
    basetime: at,
    data: [{ t: 0, v: "10" }],
  } satisfies SendPayloadOf<"2.1", typeof action>;
  const received: unknown[] = [];
  untyped(onSend, csms.session, action, (given: unknown) => void received.push(given));
  csms.handle("Heartbeat", () => ({ currentTime: at }));

  const before = station.call("Heartbeat", {});
  const sent = untyped(send, station.session, action, payload) as Promise<{
    readonly value: { readonly messageId: string };
  }>;
  const after = station.call("Heartbeat", {});
  await time.advance(0);
  const outcome = await sent;
  expect(outcome).toEqual({ ok: true, value: { messageId: expect.any(String), written: true } });
  expect(received).toEqual([payload]);
  expect(station.sent()[1]).toEqual([6, outcome.value.messageId, action, payload]);
  for (const call of [before, after]) {
    expect(await call).toEqual({ ok: true, value: { currentTime: at } });
  }
  expect(csms.sent().map((frame) => (frame as unknown[])[0])).toEqual([3, 3]);
});
