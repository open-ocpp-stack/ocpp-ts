// Which actions a session sends, handles and answers: the guards behind the
// types, for plain JavaScript callers and for whatever a peer sends.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
  onSend,
  send,
  submit,
} from "../src/index.js";
import type { Binding, Role } from "../src/index.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { refusalOf } from "../src/rpc/actions.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import { defineAction } from "../src/validation/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { forgeries, offer16, openPeer, untyped } from "./session-peer.js";

type SessionVersion = "1.6" | "2.0.1" | "2.1";
interface Options {
  readonly binding?: Binding;
  readonly offer?: unknown;
}

const peerOf = { station: "csms", csms: "station" } as const;
const rolePair = ["station", "csms"] as const;
const unsupported = { ok: false, error: { kind: "unsupported-action" } };
const notReceived = new TypeError("Action cannot be received on this session");

function peer(version: SessionVersion, role: Role, options: Options = {}) {
  const written: unknown[][] = [];
  const events: string[] = [];
  const { session, listener } = openPeer(
    version,
    role,
    async (raw) => {
      written.push(JSON.parse(raw) as unknown[]);
    },
    options as { binding?: "json"; offer?: OfferInternals<SessionVersion> },
  );
  for (const type of ["handler-error", "invalid-payload", "receive-error"] as const) {
    onEvent(session, type, (event) => events.push(event.type));
  }
  onEvent(session, "frame", ({ direction, messageType }) =>
    events.push(`${direction} ${messageType}`),
  );
  const receive = async (frame: unknown) => {
    listener.message(JSON.stringify(frame));
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  return { session, written, events, receive };
}

type Peer = ReturnType<typeof peer>;

/** The outgoing operations that may take `action`, none of which writes it. */
async function expectUnsent({ session, written, events }: Peer, action: unknown) {
  for (const operation of [call, send]) {
    await expect(untyped(operation, session, action, {})).resolves.toEqual(unsupported);
  }
  const submitted = untyped(submit, session, action, {}) as ReturnType<typeof submit>;
  await expect(submitted.outcome).resolves.toEqual(unsupported);
  expect(written).toEqual([]);
  expect(events).toEqual([]);
}

function expectUnregistered({ session }: Peer, action: unknown) {
  for (const operation of [onCall, onSend]) {
    expect(() => untyped(operation, session, action, () => ({}))).toThrow(notReceived);
  }
}

/** A CALL of `action` is answered with `code`, and no handler is asked. */
async function expectAnswer(
  { written, events, receive }: Peer,
  action: string,
  code: string,
  request = {},
) {
  await receive([2, "call-1", action, request]);
  expect(written).toEqual([[4, "call-1", code, "", {}]]);
  expect(events).toEqual(["incoming 2", "outgoing 4"]);
}

interface BindingCapabilities {
  readonly version: string;
  readonly binding: Binding;
  readonly origins: Readonly<Record<string, readonly string[]>>;
  readonly actions: Readonly<Record<string, Readonly<Record<"CALL", readonly string[]>>>>;
}
const capabilities = JSON.parse(
  readFileSync(new URL("../provenance/capabilities.json", import.meta.url), "utf8"),
) as { readonly bindings: readonly BindingCapabilities[] };
const capabilitiesOf = (binding: Binding) =>
  capabilities.bindings.find((each) => each.version === "1.6" && each.binding === binding)!;
const whitepaper = capabilitiesOf("json").origins["security-whitepaper"] ?? [];

const accepted = { status: "Accepted" };
const hashData = {
  hashAlgorithm: "SHA256",
  issuerNameHash: "a1b2",
  issuerKeyHash: "c3d4",
  serialNumber: "0123",
};
const firmware = {
  location: "https://firmware.example.com/1.bin",
  retrieveDateTime: "2026-01-01T00:00:00Z",
  signingCertificate: "-----BEGIN CERTIFICATE-----",
  signature: "c2lnbmF0dXJl",
};
/** A valid request and response of each whitepaper action. */
const exchanges: Readonly<Record<string, readonly [request: object, response: object]>> = {
  CertificateSigned: [{ certificateChain: "-----BEGIN CERTIFICATE-----" }, accepted],
  DeleteCertificate: [{ certificateHashData: hashData }, accepted],
  ExtendedTriggerMessage: [{ requestedMessage: "Heartbeat" }, accepted],
  GetInstalledCertificateIds: [{ certificateType: "CentralSystemRootCertificate" }, accepted],
  GetLog: [
    { logType: "SecurityLog", requestId: 1, log: { remoteLocation: "https://logs.example.com" } },
    accepted,
  ],
  InstallCertificate: [
    {
      certificateType: "CentralSystemRootCertificate",
      certificate: "-----BEGIN CERTIFICATE-----",
    },
    accepted,
  ],
  LogStatusNotification: [{ status: "Uploaded", requestId: 1 }, {}],
  SecurityEventNotification: [{ type: "FirmwareUpdated", timestamp: "2026-01-01T00:00:00Z" }, {}],
  SignCertificate: [{ csr: "-----BEGIN CERTIFICATE REQUEST-----" }, accepted],
  SignedFirmwareStatusNotification: [{ status: "Installed", requestId: 1 }, {}],
  SignedUpdateFirmware: [{ requestId: 1, firmware }, accepted],
};

describe("the 11 actions of the OCPP 1.6 Security Whitepaper", () => {
  const routes = whitepaper.map((action) => {
    const senders = rolePair.filter((role) =>
      capabilitiesOf("json").actions[role]?.CALL.includes(action),
    );
    return [action, senders[0]!] as const;
  });

  it("are 4 actions of the station and 7 of the CSMS, on JSON only", () => {
    const from = (sender: Role) =>
      routes.filter((route) => route[1] === sender).map(([action]) => action);
    expect(whitepaper).toHaveLength(11);
    expect(from("station")).toEqual([
      "LogStatusNotification",
      "SecurityEventNotification",
      "SignCertificate",
      "SignedFirmwareStatusNotification",
    ]);
    expect(from("csms")).toHaveLength(7);
    expect(capabilitiesOf("soap").origins["security-whitepaper"]).toBeUndefined();
  });

  describe.each(routes)("%s, from the %s", (action, sender) => {
    it.each(rolePair)("is neither sent nor handled by a 1.6 SOAP %s", async (role) => {
      const soap = peer("1.6", role, { binding: "soap" });
      await expectUnsent(soap, action);
      expectUnregistered(soap, action);
    });

    it.each(rolePair)("is answered NotSupported by a 1.6 SOAP %s", async (role) => {
      await expectAnswer(peer("1.6", role, { binding: "soap" }), action, "NotSupported");
    });

    it("is sent and handled in its direction on 1.6 JSON", async () => {
      const [request, response] = exchanges[action]!;
      const caller = peer("1.6", sender);
      const outcome = untyped(call, caller.session, action, request);
      expect(caller.written).toEqual([[2, "1", action, request]]);
      await caller.receive([3, "1", response]);
      await expect(outcome).resolves.toEqual({ ok: true, value: response });

      const receiver = peer("1.6", peerOf[sender]);
      untyped(onCall, receiver.session, action, () => response);
      await receiver.receive([2, "call-1", action, request]);
      expect(receiver.written).toEqual([[3, "call-1", response]]);
    });

    it("is refused in the other direction on 1.6 JSON", async () => {
      await expectUnsent(peer("1.6", peerOf[sender]), action);
      const receiver = peer("1.6", sender);
      expectUnregistered(receiver, action);
      await expectAnswer(receiver, action, "NotSupported");
    });
  });
});

describe("actions without a route between a station and a CSMS", () => {
  it.each([
    ["1.6", "station", "Reset"],
    ["1.6", "csms", "BootNotification"],
    ["2.0.1", "csms", "PublishFirmware"],
    ["2.0.1", "csms", "UnpublishFirmware"],
    ["2.0.1", "station", "PublishFirmwareStatusNotification"],
    ["2.1", "csms", "PublishFirmware"],
    ["2.1", "csms", "UnpublishFirmware"],
    ["2.1", "station", "PublishFirmwareStatusNotification"],
    ["2.1", "csms", "NotifyPeriodicEventStream"],
  ] as const)("on %s, %s to its peer: %s", async (version, sender, action) => {
    await expectUnsent(peer(version, sender), action);
    const receiver = peer(version, peerOf[sender]);
    // The SEND of 2.1 has a route to the CSMS, in a SEND only.
    if (action !== "NotifyPeriodicEventStream") expectUnregistered(receiver, action);
    await expectAnswer(receiver, action, "NotSupported");
  });

  it.each([
    ["1.6", "json", "NotifyEvent"],
    ["1.6", "soap", "NotifyEvent"],
    ["2.0.1", "json", "OpenPeriodicEventStream"],
    ["2.1", "json", "RemoteStartTransaction"],
    ["2.1", "json", "toString"],
    ["2.1", "json", "__proto__"],
  ] as const)("%s %s does not know %s", async (version, binding, action) => {
    for (const role of rolePair) {
      const session = peer(version, role, { binding });
      await expectUnsent(session, action);
      expectUnregistered(session, action);
      await expectAnswer(session, action, "NotImplemented");
    }
  });

  it.each([[undefined], [null], [1], [{}], [["Reset"]], [Symbol("Reset")], [() => "Reset"]])(
    "a plain JavaScript caller gives %s",
    async (action) => {
      const hostile = { toString: () => "BootNotification" };
      for (const version of ["1.6", "2.1"] as const) {
        for (const role of rolePair) {
          for (const given of [action, hostile]) {
            await expectUnsent(peer(version, role), given);
            expectUnregistered(peer(version, role), given);
          }
        }
      }
    },
  );

  it("answers NotSupported to a known action without handler", async () => {
    const station = peer("2.1", "station");
    const variable = { component: { name: "Clock" }, variable: { name: "DateTime" } };
    await expectAnswer(station, "GetVariables", "NotSupported", { getVariableData: [variable] });
    const soap = peer("1.6", "station", { binding: "soap" });
    await expectAnswer(soap, "Reset", "NotSupported", { type: "Soft" });
  });

  it("keeps a handler registered again, whatever its first registration does", async () => {
    const { session, written, receive } = peer("2.1", "station");
    const handler = () => ({ status: "Accepted" });
    const first = untyped(onCall, session, "Reset", handler) as () => void;
    first();
    untyped(onCall, session, "Reset", handler);
    first();
    await receive([2, "call-1", "Reset", { type: "Immediate" }]);
    expect(written).toEqual([[3, "call-1", { status: "Accepted" }]]);
  });

  it("refuses the action before its payload", async () => {
    const station = peer("1.6", "station", { binding: "soap" });
    await station.receive([2, "call-1", "GetLog", null]);
    expect(station.written).toEqual([[4, "call-1", "NotSupported", "", {}]]);
    expect(station.events).not.toContain("invalid-payload");
  });

  // The decoder refuses these payloads before the session sees the action.
  describe.each([
    ["an array", []],
    ["a string", "x"],
    ["a number", 1],
    ["a boolean", true],
  ] as const)("before a payload that is %s", (_, payload) => {
    it.each([
      ["a whitepaper action over SOAP", "1.6", "station", "soap", "GetLog", "NotSupported"],
      ["an unknown action", "1.6", "station", "json", "Nothing", "NotImplemented"],
      ["an unknown action", "2.1", "csms", "json", "Nothing", "NotImplemented"],
      ["the wrong direction", "1.6", "station", "json", "BootNotification", "NotSupported"],
      ["the wrong direction", "2.0.1", "csms", "json", "Reset", "NotSupported"],
      [
        "a SEND action in a CALL",
        "2.1",
        "csms",
        "json",
        "NotifyPeriodicEventStream",
        "NotSupported",
      ],
    ] as const)("refuses %s on %s at a %s over %s", async (...row) => {
      const [, version, role, binding, action, code] = row;
      const { written, events, receive } = peer(version, role, { binding });
      await receive([2, "call-1", action, payload]);
      expect(written).toEqual([[4, "call-1", code, "", {}]]);
      // A frame that the decoder refuses gives no `frame` event.
      expect(events).toEqual(["outgoing 4"]);
    });

    it.each([
      ["an unknown action", "csms", "Nothing"],
      ["a CALL action", "csms", "BootNotification"],
      ["the wrong direction", "station", "NotifyPeriodicEventStream"],
    ] as const)("drops a SEND of %s at a %s", async (_case, role, action) => {
      const { written, events, receive } = peer("2.1", role);
      await receive([6, "send-1", action, payload]);
      expect(written).toEqual([]);
      expect(events).toEqual([]);
    });

    it.each([
      ["1.6", "FormationViolation"],
      ["2.0.1", "ProtocolError"],
      ["2.1", "ProtocolError"],
    ] as const)("answers an authorized CALL on %s with %s", async (version, code) => {
      const { written, events, receive } = peer(version, "station");
      await receive([2, "call-1", "Reset", payload]);
      expect(written).toEqual([[4, "call-1", code, "", {}]]);
      expect(events).toEqual(["invalid-payload", "outgoing 4"]);
    });

    it("reports an authorized SEND", async () => {
      const { written, events, receive } = peer("2.1", "csms");
      await receive([6, "send-1", "NotifyPeriodicEventStream", payload]);
      expect(written).toEqual([]);
      expect(events).toEqual(["invalid-payload"]);
    });
  });

  it("refuses, without throwing, every message of a profile that does not exist", async () => {
    const soap = peer("2.1", "csms", { binding: "soap" });
    await expectUnsent(soap, "Reset");
    expectUnregistered(soap, "BootNotification");
    await expectAnswer(soap, "BootNotification", "NotSupported");
    await soap.receive([6, "send-1", "NotifyPeriodicEventStream", {}]);
    expect(soap.events).toEqual(["incoming 2", "outgoing 4", "incoming 6"]);
  });
});

describe("SEND", () => {
  const data = [{ t: 0, v: "10" }];
  const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data };

  it.each([
    ["1.6", "json", "station"],
    ["1.6", "json", "csms"],
    ["1.6", "soap", "station"],
    ["1.6", "soap", "csms"],
    ["2.0.1", "json", "station"],
    ["2.0.1", "json", "csms"],
    ["2.1", "json", "csms"],
  ] as const)("is not sent on %s %s by a %s", async (version, binding, role) => {
    const session = peer(version, role, { binding });
    for (const action of ["NotifyPeriodicEventStream", "BootNotification", "Reset"]) {
      await expect(untyped(send, session.session, action, stream)).resolves.toEqual(unsupported);
    }
    expect(session.written).toEqual([]);
    expect(session.events).toEqual([]);
  });

  it("carries no CALL action on 2.1, and a CALL no SEND action", async () => {
    const station = peer("2.1", "station");
    await expect(untyped(send, station.session, "BootNotification", {})).resolves.toEqual(
      unsupported,
    );
    await expect(
      untyped(call, station.session, "NotifyPeriodicEventStream", stream),
    ).resolves.toEqual(unsupported);
    const csms = peer("2.1", "csms");
    expect(() => untyped(onSend, csms.session, "BootNotification", () => {})).toThrow(notReceived);
    expect(() => untyped(onCall, csms.session, "NotifyPeriodicEventStream", () => ({}))).toThrow(
      notReceived,
    );
    expect([...station.written, ...csms.written]).toEqual([]);
  });

  it("consumes no message id when it is refused", async () => {
    const station = peer("2.1", "station");
    await untyped(send, station.session, "Reset", {});
    await untyped(send, station.session, "NotifyPeriodicEventStream", stream);
    expect(station.written).toEqual([[6, "1", "NotifyPeriodicEventStream", stream]]);
  });

  it("is never answered, and reaches no handler when it is refused", async () => {
    const csms = peer("2.1", "csms");
    const received: string[] = [];
    untyped(onCall, csms.session, "BootNotification", () => {
      received.push("CALL");
      return {};
    });
    for (const action of ["BootNotification", "Reset", "Unknown", "__proto__"]) {
      await csms.receive([6, "send-1", action, {}]);
    }
    // No station receives a SEND.
    const station = peer("2.1", "station");
    await station.receive([6, "send-1", "NotifyPeriodicEventStream", {}]);
    expect(received).toEqual([]);
    expect([...csms.written, ...station.written]).toEqual([]);
    expect(csms.events).toEqual(Array(4).fill("incoming 6"));
  });

  it("reports no payload of a refused action", async () => {
    const csms = peer("2.1", "csms");
    await csms.receive([6, "send-1", "BootNotification", null]);
    expect(csms.events).toEqual(["incoming 6"]);
  });
});

describe("the actions of an extension registry", () => {
  const ping = defineAction({
    action: "VendorPing",
    request: { $schema: "http://json-schema.org/draft-04/schema#", type: "object" },
    response: { $schema: "http://json-schema.org/draft-04/schema#", type: "object" },
    routes: [{ sender: "csms", receiver: "station" }],
  });
  const offer = offerInternals(
    defineOffer({
      version: "1.6",
      binding: "json",
      schemas: schemas16,
      extensions: { actions: [ping] },
    }),
  );

  it("travel along their routes", async () => {
    const csms = peer("1.6", "csms", { offer });
    void untyped(call, csms.session, "VendorPing", {});
    expect(csms.written).toEqual([[2, "1", "VendorPing", {}]]);

    const station = peer("1.6", "station", { offer });
    untyped(onCall, station.session, "VendorPing", () => ({ ok: true }));
    await station.receive([2, "call-1", "VendorPing", {}]);
    expect(station.written).toEqual([[3, "call-1", { ok: true }]]);
  });

  it("are refused in the other direction", async () => {
    await expectUnsent(peer("1.6", "station", { offer }), "VendorPing");
    const csms = peer("1.6", "csms", { offer });
    expectUnregistered(csms, "VendorPing");
    await expectAnswer(csms, "VendorPing", "NotSupported");
  });

  it.each([
    ["without the registry", {}, "NotImplemented"],
    ["on SOAP", { offer, binding: "soap" }, "NotSupported"],
  ] as const)("are refused %s", async (_, options, code) => {
    await expectUnsent(peer("1.6", "csms", options), "VendorPing");
    const station = peer("1.6", "station", options);
    expectUnregistered(station, "VendorPing");
    await expectAnswer(station, "VendorPing", code);
  });
});

describe("an operation given a value that is not a session", () => {
  const station = createStation({ offers: [offer16] });
  const connection = connectMemory(station, createCsms({ offers: [offer16] }));
  if (!connection.ok) throw new Error("Expected a connection");
  const values = [
    ...forgeries(connection.value.station),
    ["offer", offer16],
    ["endpoint", station],
    ["connection", connection],
    ["pair of sessions", connection.value],
  ] as const;
  const boot = { chargePointVendor: "Example", chargePointModel: "A" };
  const notASession = new TypeError("Expected an SDK-negotiated session");

  it.each(values)("throws a TypeError (%s)", async (_, value) => {
    expect(() => untyped(call, value, "BootNotification", boot)).toThrow(notASession);
    expect(() => untyped(submit, value, "BootNotification", boot)).toThrow(notASession);
    expect(() => untyped(onCall, value, "Reset", () => ({}))).toThrow(notASession);
    expect(() => untyped(onSend, value, "NotifyPeriodicEventStream", () => {})).toThrow(
      notASession,
    );
    // An endpoint has events of its own (ADR 0016).
    if (value !== station) {
      expect(() => untyped(onEvent, value, "frame", () => {})).toThrow(notASession);
    }
    await expect(untyped(send, value, "NotifyPeriodicEventStream", {})).rejects.toThrow(
      notASession,
    );
  });
});

describe("the actions of an OCPP 1.2 or 1.5 JSON session", () => {
  const offer = { extensions: {} };

  it.each(["1.2", "1.5"] as const)("calls the actions of OCPP %s on JSON", (version) => {
    const scope = { version, binding: "json", offer } as const;
    expect(refusalOf(scope, "call", "BootNotification", "station")).toBeUndefined();
    expect(refusalOf(scope, "call", "Reset", "csms")).toBeUndefined();
    expect(refusalOf(scope, "call", "Reset", "station")).toBe("NotSupported");
    expect(refusalOf(scope, "call", "SignedUpdateFirmware", "csms")).toBe("NotImplemented");
  });

  it.each(["1.2", "1.5"] as const)("refuses SEND, and authorizes SOAP, on OCPP %s", (version) => {
    const json = { version, binding: "json", offer } as const;
    expect(refusalOf(json, "send", "BootNotification", "station")).toBe("NotSupported");
    // OCPP-S of these versions carries their whole catalog (#55).
    const soap = { version, binding: "soap", offer } as const;
    expect(refusalOf(soap, "call", "BootNotification", "station")).toBeUndefined();
    expect(refusalOf(soap, "send", "BootNotification", "station")).toBe("NotSupported");
  });

  it("refuses SOAP on OCPP 2.0.1 and 2.1, from a plain JavaScript caller", () => {
    for (const version of ["2.0.1", "2.1"] as const) {
      const soap = { version, binding: "soap", offer } as unknown as {
        version: "1.6";
        binding: "soap";
        offer: typeof offer;
      };
      expect(refusalOf(soap, "call", "BootNotification", "station")).toBe("NotSupported");
    }
  });
});
