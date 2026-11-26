import { describe, expect, it, vi } from "vite-plus/test";
import { call, connectMemory, createCsms, createStation, defineOffer } from "../src/index.js";
import { onCall, onCalls, onSend } from "../src/index.js";
import type { HandlerContext } from "../src/index.js";
import { defineAction } from "../src/validation/index.js";
import { schemas } from "../src/validation/v16.js";
import { at, error, openHandlers, sides, stream, streamed } from "./handler-peer.js";
import { watchRejections } from "./rpc-integration-pair.js";
import { connect16, forgeries, offer16, unwrap, untyped } from "./session-peer.js";

watchRejections();

const refused = "Action cannot be received on this session";
const taken = "An action handler is already registered";

/** A CSMS of OCPP 1.6 that receives Heartbeat and StatusNotification. */
function open() {
  const peer = openHandlers("1.6", "csms");
  const { session, give, written } = peer;
  let last = 0;
  return {
    ...peer,
    add: (map: unknown) => untyped(onCalls, session, map) as () => void,
    /** What a Heartbeat and a StatusNotification are answered: a payload or a code. */
    async answers() {
      const payload = { connectorId: 0, errorCode: "NoError", status: "Available" };
      const ids = [`h-${++last}`, `s-${last}`] as const;
      give([2, ids[0], "Heartbeat", {}]);
      give([2, ids[1], "StatusNotification", payload]);
      await peer.time.advance(0);
      const replies = new Map(
        written().map((frame) => {
          const [, id, content] = frame as readonly [number, string, unknown];
          return [id, content];
        }),
      );
      return ids.map((id) => replies.get(id));
    },
  };
}
const beat = { currentTime: at };
const heartbeat = () => beat;
const status = () => ({});
const none = ["NotSupported", "NotSupported"];

describe.each(sides)("onCalls on %s at a %s", (version, role) => {
  it("registers the handlers of a map, and removes them", async () => {
    const { session, action, response, frame, receive, written } = openHandlers(version, role);
    const handler = vi.fn((_: unknown, context: HandlerContext) => void context);
    const second = role === "csms" ? "BootNotification" : "GetLocalListVersion";
    const remove = untyped(onCalls, session, {
      [action]: (request: unknown, context: HandlerContext) => {
        handler(request, context);
        return response;
      },
      [second]: () => response,
    }) as () => void;
    await receive(frame());
    expect(written()).toEqual([[3, "a-1", response]]);
    expect(handler.mock.calls).toEqual([
      [frame()[3], expect.objectContaining({ session, action, messageId: "a-1" })],
    ]);
    expect(() => untyped(onCall, session, second, () => response)).toThrow(taken);
    remove();
    await receive(frame("a-2"));
    expect(written().slice(1)).toEqual([error("NotSupported", "a-2")]);
    untyped(onCall, session, second, () => response);
  });
});

describe("the map of onCalls", () => {
  it("may be empty", async () => {
    const { add, answers } = open();
    const remove = add({});
    expect(remove()).toBeUndefined();
    expect(await answers()).toEqual(none);
  });

  it("may be an instance spread in a literal, which has its fields only", async () => {
    class Handlers {
      readonly StatusNotification = status;
      Heartbeat() {
        return beat;
      }
    }
    const { add, answers } = open();
    add({ ...new Handlers() });
    expect(await answers()).toEqual(["NotSupported", {}]);
  });

  it("is read once, at the registration", async () => {
    const { add, answers } = open();
    const read = vi.fn(() => heartbeat);
    const map = {
      get Heartbeat() {
        return read();
      },
      StatusNotification: status as unknown,
    };
    add(map);
    map.StatusNotification = () => ({ whatever: 1 });
    expect(await answers()).toEqual([beat, {}]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("gives its own enumerable strings only", async () => {
    const { add, answers } = open();
    const map = {};
    Object.defineProperty(map, "BootNotification", { value: 1, enumerable: false });
    add(Object.assign(map, { [Symbol("Nothing")]: 1, StatusNotification: status }));
    expect(await answers()).toEqual(["NotSupported", {}]);
    const { add: addNull, answers: answersNull } = open();
    addNull(Object.assign(Object.create(null) as object, { Heartbeat: heartbeat }));
    expect(await answersNull()).toEqual([beat, "NotSupported"]);
  });

  it("is not what its handlers are called on", async () => {
    const { add, answers } = open();
    const receivers: unknown[] = [];
    add({
      Heartbeat(this: unknown) {
        receivers.push(this);
        return beat;
      },
    });
    expect(await answers()).toEqual([beat, "NotSupported"]);
    expect(receivers).toEqual([undefined]);
  });

  it("whose getter throws registers nothing", async () => {
    const { add, answers } = open();
    const cause = new Error("no handler");
    const map = {
      StatusNotification: status,
      get Heartbeat(): never {
        throw cause;
      },
    };
    expect(() => add(map)).toThrow(cause);
    expect(await answers()).toEqual(none);
  });

  it("whose getter registers one of its actions is refused", async () => {
    const { add, answers } = open();
    const map = {
      get StatusNotification() {
        add({ Heartbeat: heartbeat });
        return status;
      },
      Heartbeat: () => ({ currentTime: "another" }),
    };
    expect(() => add(map)).toThrow(taken);
    expect(await answers()).toEqual([beat, "NotSupported"]);
  });
});

describe("onCalls refuses", () => {
  it.each(forgeries(connect16().station))("a session that is a %s", (_, forged) => {
    expect(() => untyped(onCalls, forged, {})).toThrow(
      new TypeError("Expected an SDK-negotiated session"),
    );
  });

  class Handlers {
    Heartbeat() {
      return beat;
    }
  }
  class Fields {
    readonly Heartbeat = heartbeat;
  }
  it.each<[string, unknown]>([
    ["undefined", undefined],
    ["null", null],
    ["a text", "Heartbeat"],
    ["a number", 1],
    ["an empty array", []],
    ["an array", [heartbeat]],
    ["a function", heartbeat],
    ["a class", Handlers],
    // Its methods are not its own: none would be registered.
    ["an instance with methods", new Handlers()],
    ["an instance with fields", new Fields()],
    ["an instance with both", Object.assign(new Handlers(), { StatusNotification: status })],
    ["an heir of a map", Object.create({ Heartbeat: heartbeat })],
    ["a `Map`", new Map([["Heartbeat", heartbeat]])],
    ["a promise", Promise.resolve({ Heartbeat: heartbeat })],
    ["a proxy of an instance", new Proxy(new Handlers(), {})],
  ])("a map that is %s", async (_, map) => {
    const { add, answers } = open();
    expect(() => add(map)).toThrow(new TypeError("Expected a plain object of action handlers"));
    expect(await answers()).toEqual(none);
  });

  it("an instance before it reads its handlers", () => {
    const read = vi.fn(() => heartbeat);
    class Getters {}
    const map = Object.defineProperty(new Getters(), "Heartbeat", { get: read, enumerable: true });
    expect(() => open().add(map)).toThrow(TypeError);
    expect(read).not.toHaveBeenCalled();
  });

  it.each([undefined, null, "handler", {}, 0])("a handler that is %s", async (handler) => {
    const { add, answers } = open();
    for (const map of [
      { StatusNotification: status, Heartbeat: handler },
      { Heartbeat: handler, StatusNotification: status },
    ]) {
      expect(() => add(map)).toThrow(new TypeError("An action handler must be a function"));
    }
    expect(await answers()).toEqual(none);
  });

  it.each([
    "Nothing",
    "heartbeat",
    "Reset",
    stream,
    "SecureFirmware",
    "__proto__",
    "constructor",
    "toString",
  ])("the action %s, and registers none of the others", async (action) => {
    const { add, answers } = open();
    const entries = [
      ["Heartbeat", heartbeat],
      [action, heartbeat],
      ["StatusNotification", status],
    ] as const;
    for (const list of [entries, entries.toReversed()]) {
      // `fromEntries` defines `__proto__` as an own property.
      expect(() => add(Object.fromEntries(list))).toThrow(new TypeError(refused));
    }
    expect(await answers()).toEqual(none);
  });

  it("an action that has a handler, and registers none of the others", async () => {
    const { add, answers } = open();
    const remove = add({ Heartbeat: heartbeat });
    const other = () => ({ currentTime: "another" });
    for (const map of [
      { StatusNotification: status, Heartbeat: other },
      { Heartbeat: other, StatusNotification: status },
    ]) {
      expect(() => add(map)).toThrow(new Error(taken));
    }
    expect(await answers()).toEqual([beat, "NotSupported"]);
    remove();
    expect(await answers()).toEqual(none);
  });

  it("what it can before telling that an action has a handler", () => {
    const { add } = open();
    add({ Heartbeat: heartbeat });
    expect(() => add({ Heartbeat: heartbeat, Reset: status })).toThrow(new TypeError(refused));
    expect(() => add({ Heartbeat: heartbeat, Reset: 1 })).toThrow("must be a function");
  });
});

describe("the removal of onCalls", () => {
  it("removes what it registered, once, and nothing registered since", async () => {
    const { add, session, answers } = open();
    // The same functions: what tells them apart is their registration.
    const map = { Heartbeat: heartbeat, StatusNotification: status };
    const first = add(map);
    first();
    const second = add(map);
    first();
    first();
    expect(await answers()).toEqual([beat, {}]);
    second();
    const remove = untyped(onCall, session, "Heartbeat", heartbeat) as () => void;
    first();
    second();
    expect(await answers()).toEqual([beat, "NotSupported"]);
    remove();
    expect(await answers()).toEqual(none);
  });

  it("leaves no handler after 1,000 registrations", async () => {
    const { add, answers } = open();
    const map = { Heartbeat: heartbeat, StatusNotification: status };
    const removals = Array.from({ length: 1000 }, () => {
      const remove = add(map);
      remove();
      return remove;
    });
    expect(await answers()).toEqual(none);
    const remove = add(map);
    for (const each of removals) each();
    expect(await answers()).toEqual([beat, {}]);
    remove();
    expect(await answers()).toEqual(none);
  });
});

it("takes the vendor actions that its peer sends", async () => {
  const schema = { $schema: "http://json-schema.org/draft-04/schema#", type: "object" } as const;
  const vendor = (action: "VendorPing" | "VendorDoor", sender: "station" | "csms") =>
    defineAction({
      action,
      request: schema,
      response: schema,
      routes: [{ sender, receiver: sender === "csms" ? "station" : "csms" }],
    });
  const actions = [vendor("VendorPing", "csms"), vendor("VendorDoor", "station")];
  const offer = defineOffer({ version: "1.6", binding: "json", schemas, extensions: { actions } });
  const { station, csms } = unwrap(
    connectMemory(createStation({ offers: [offer] }), createCsms({ offers: [offer] })),
  );
  untyped(onCalls, station, { VendorPing: () => ({ pong: 1 }), Reset: () => ({}) });
  expect(() => untyped(onCalls, station, { VendorDoor: () => ({}) })).toThrow(refused);
  expect(await untyped(call, csms, "VendorPing", {})).toEqual({ ok: true, value: { pong: 1 } });
  const plain = unwrap(
    connectMemory(createStation({ offers: [offer16] }), createCsms({ offers: [offer] })),
  );
  expect(() => untyped(onCalls, plain.station, { VendorPing: () => ({}) })).toThrow(refused);
});

describe("onCall and onSend refuse", () => {
  const handlers = [undefined, null, "handler", {}, 0];
  const refusal = new TypeError("An action handler must be a function");

  it.each(handlers)("a handler that is %s, and register nothing", async (handler) => {
    const { session, add, answers } = open();
    expect(() => untyped(onCall, session, "Heartbeat", handler)).toThrow(refusal);
    expect(await answers()).toEqual(none);
    untyped(onCall, session, "Heartbeat", heartbeat);
    add({ StatusNotification: status });
    expect(await answers()).toEqual([beat, {}]);
  });

  it.each(handlers)("a SEND handler that is %s, and register nothing", async (handler) => {
    const { session, receive, handleSend } = openHandlers("2.1", "csms");
    expect(() => untyped(onSend, session, stream, handler)).toThrow(refusal);
    const received: unknown[] = [];
    handleSend((payload: never) => void received.push(payload));
    await receive([6, "a-1", stream, streamed]);
    expect(received).toEqual([streamed]);
  });

  it("a handler that is not a function before telling that an action has one", () => {
    const { session } = open();
    untyped(onCall, session, "Heartbeat", heartbeat);
    expect(() => untyped(onCall, session, "Heartbeat", 1)).toThrow(refusal);
    expect(() => untyped(onCall, session, "Heartbeat", heartbeat)).toThrow(new Error(taken));
  });

  it("a SEND handler that is not a function before telling that it has one", () => {
    const { session, handleSend } = openHandlers("2.1", "csms");
    handleSend(() => undefined);
    expect(() => untyped(onSend, session, stream, 1)).toThrow(refusal);
    expect(() => handleSend(() => undefined)).toThrow(new Error(taken));
  });
});
