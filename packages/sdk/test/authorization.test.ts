import { describe, expect, it } from "vite-plus/test";

import { actionCatalog } from "../src/model/index.js";
import type { ActionRole, Version } from "../src/model/index.js";
import { authorizationCodes, categoryCodes } from "../src/validation/codes.js";
import { authorizeAction } from "../src/validation/index.js";
import type { AuthorizationInput } from "../src/validation/index.js";

const versions = Object.keys(actionCatalog) as Version[];
type Route = { readonly sender: ActionRole; readonly receiver: ActionRole };
type Entry = { readonly CALL: readonly Route[]; readonly SEND: readonly Route[] };
const entries = (version: Version) =>
  Object.entries(actionCatalog[version] as Readonly<Record<string, Entry>>);

/** Calls `authorizeAction` with values the input type would refuse. */
const authorizeUnchecked = (input: Record<string, unknown>) =>
  authorizeAction(input as unknown as AuthorizationInput);

const call = (version: Version, action: string, sender: ActionRole, receiver: ActionRole) =>
  authorizeUnchecked({ version, action, frame: "call", sender, receiver });

describe("authorizeAction", () => {
  for (const version of versions) {
    describe(version, () => {
      const codes = authorizationCodes[version];

      it("allows a station BootNotification and a CSMS Reset", () => {
        expect(call(version, "BootNotification", "station", "csms")).toEqual({
          ok: true,
          value: undefined,
        });
        expect(call(version, "Reset", "csms", "station")).toEqual({ ok: true, value: undefined });
      });

      it("refuses the reverse directions", () => {
        expect(call(version, "BootNotification", "csms", "station")).toEqual({
          ok: false,
          error: {
            version,
            action: "BootNotification",
            frame: "call",
            reason: "direction-not-allowed",
            code: codes["direction-not-allowed"],
          },
        });
        const reset = call(version, "Reset", "station", "csms");
        expect(reset.ok || reset.error.reason).toBe("direction-not-allowed");
      });

      it("allows every route of the catalog and only between its roles", () => {
        for (const [action, entry] of entries(version)) {
          for (const frame of ["CALL", "SEND"] as const) {
            for (const { sender, receiver } of entry[frame]) {
              const input = { version, action, sender, receiver };
              const kind = frame === "CALL" ? "call" : "send";
              expect(authorizeUnchecked({ ...input, frame: kind }), action).toEqual({
                ok: true,
                value: undefined,
              });
              const swapped = { ...input, sender: receiver, receiver: sender, frame: kind };
              const listed = entry[frame].some(
                (route) => route.sender === receiver && route.receiver === sender,
              );
              expect(authorizeUnchecked(swapped).ok, action).toBe(listed);
            }
          }
        }
      });

      it("routes the Local Controller only where the catalog does", () => {
        const routes = entries(version).flatMap(([action, entry]) =>
          entry.CALL.filter(
            (route) => route.sender === "local-controller" || route.receiver === "local-controller",
          ).map((route) => ({ action, ...route })),
        );
        if (version === "1.2" || version === "1.5" || version === "1.6") {
          // OCPP 1.x has no Local Controller role.
          expect(routes).toEqual([]);
          const result = call(version, "BootNotification", "local-controller", "csms");
          expect(result.ok || result.error.reason).toBe("direction-not-allowed");
          return;
        }
        expect(routes.length).toBeGreaterThan(0);
        for (const { action, sender, receiver } of routes) {
          expect(call(version, action, sender, receiver).ok, action).toBe(true);
          // A Local Controller route does not open the same action to a station.
          const asStation = sender === "local-controller" ? { sender: "station" } : {};
          const asStationTarget = receiver === "local-controller" ? { receiver: "station" } : {};
          const result = authorizeUnchecked({
            version,
            action,
            frame: "call",
            sender,
            receiver,
            ...asStation,
            ...asStationTarget,
          });
          expect(result.ok || result.error.reason, action).toBe("direction-not-allowed");
        }
      });

      it("knows no action of another version", () => {
        // 2.1 lists every 2.0.1 action: its foreign actions come from 1.6 only.
        const foreign = versions
          .filter((other) => other !== version)
          .flatMap((other) => Object.keys(actionCatalog[other]))
          .filter((action) => !Object.hasOwn(actionCatalog[version], action));
        expect(foreign.length).toBeGreaterThan(0);
        for (const action of new Set(foreign)) {
          expect(call(version, action, "station", "csms"), action).toEqual({
            ok: false,
            error: {
              version,
              action,
              frame: "call",
              reason: "unknown-action",
              code: codes["unknown-action"],
            },
          });
        }
      });

      it("treats any string as an action without throwing", () => {
        for (const action of ["", "toString", "__proto__", "constructor", "bootnotification"]) {
          const result = call(version, action, "station", "csms");
          expect(result.ok || result.error.reason, action).toBe("unknown-action");
        }
      });

      it("uses the version's code table", () => {
        expect(codes["unknown-action"]).toBe(categoryCodes[version]["unknown-action"]);
        expect(codes).toEqual({
          "unknown-action": "NotImplemented",
          "binding-not-supported": "NotSupported",
          "wrong-frame": "NotSupported",
          "direction-not-allowed": "NotSupported",
        });
      });
    });
  }

  // Pinned by hand from the portTypes of the official WSDLs (CentralSystemService:
  // station to CSMS, ChargePointService: CSMS to station), not from the catalog.
  const legacyActions = {
    "1.2": {
      station: [
        "Authorize",
        "BootNotification",
        "DiagnosticsStatusNotification",
        "FirmwareStatusNotification",
        "Heartbeat",
        "MeterValues",
        "StartTransaction",
        "StatusNotification",
        "StopTransaction",
      ],
      csms: [
        "ChangeAvailability",
        "ChangeConfiguration",
        "ClearCache",
        "GetDiagnostics",
        "RemoteStartTransaction",
        "RemoteStopTransaction",
        "Reset",
        "UnlockConnector",
        "UpdateFirmware",
      ],
    },
    "1.5": {
      station: [
        "Authorize",
        "BootNotification",
        "DataTransfer",
        "DiagnosticsStatusNotification",
        "FirmwareStatusNotification",
        "Heartbeat",
        "MeterValues",
        "StartTransaction",
        "StatusNotification",
        "StopTransaction",
      ],
      csms: [
        "CancelReservation",
        "ChangeAvailability",
        "ChangeConfiguration",
        "ClearCache",
        "DataTransfer",
        "GetConfiguration",
        "GetDiagnostics",
        "GetLocalListVersion",
        "RemoteStartTransaction",
        "RemoteStopTransaction",
        "ReserveNow",
        "Reset",
        "SendLocalList",
        "UnlockConnector",
        "UpdateFirmware",
      ],
    },
  } as const;

  describe.each(["1.2", "1.5"] as const)("the OCPP %s actions", (version) => {
    const pinned: Readonly<Record<"station" | "csms", readonly string[]>> = legacyActions[version];
    const expected = [
      ...pinned.station.map((action) => ({ action, sender: "station", receiver: "csms" }) as const),
      ...pinned.csms.map((action) => ({ action, sender: "csms", receiver: "station" }) as const),
    ];
    const refused = (action: string, reason: string, code: string) => ({
      ok: false,
      error: { version, action, frame: "call", reason, code },
    });

    it("are the pinned CALL routes and nothing else", () => {
      const key = (route: Route & { readonly action: string }) =>
        `${route.action} ${route.sender} ${route.receiver}`;
      const listed = entries(version).flatMap(([action, entry]) =>
        entry.CALL.map((route) => ({ action, ...route })),
      );
      expect(listed.map(key).sort()).toEqual(expected.map(key).sort());
      expect(entries(version).flatMap(([, entry]) => entry.SEND)).toEqual([]);
    });

    it.each(expected)("allows $action from $sender", ({ action, sender, receiver }) => {
      expect(call(version, action, sender, receiver)).toEqual({ ok: true, value: undefined });
    });

    it.each(expected.filter(({ action }) => action !== "DataTransfer"))(
      "answers NotSupported to $action from $receiver",
      ({ action, sender, receiver }) => {
        expect(call(version, action, receiver, sender)).toEqual(
          refused(action, "direction-not-allowed", "NotSupported"),
        );
      },
    );

    it.each(expected)(
      "gives $action from $sender no local-controller route",
      ({ action, sender, receiver }) => {
        for (const [from, to] of [
          ["local-controller", receiver],
          [sender, "local-controller"],
        ] as const) {
          expect(call(version, action, from, to)).toEqual(
            refused(action, "direction-not-allowed", "NotSupported"),
          );
        }
      },
    );

    // TriggerMessage and SetChargingProfile arrive with 1.6, SecurityEventNotification
    // with its Security Whitepaper, the last two with 2.0.1 and 2.1.
    it.each([
      "TriggerMessage",
      "SetChargingProfile",
      "SecurityEventNotification",
      "RequestStartTransaction",
      "NotifyPeriodicEventStream",
      ...(version === "1.2" ? ["DataTransfer", "GetConfiguration"] : []),
    ])("answers NotImplemented to %s", (action) => {
      for (const [sender, receiver] of [
        ["station", "csms"],
        ["csms", "station"],
      ] as const) {
        expect(call(version, action, sender, receiver)).toEqual(
          refused(action, "unknown-action", "NotImplemented"),
        );
      }
    });
  });

  it("allows the OCPP 1.5 DataTransfer both ways", () => {
    for (const [sender, receiver] of [
      ["station", "csms"],
      ["csms", "station"],
    ] as const) {
      expect(call("1.5", "DataTransfer", sender, receiver)).toEqual({
        ok: true,
        value: undefined,
      });
    }
  });

  describe("OCPP 1.6 Security Whitepaper actions", () => {
    const fromStation = [
      "LogStatusNotification",
      "SecurityEventNotification",
      "SignCertificate",
      "SignedFirmwareStatusNotification",
    ];
    const fromCsms = [
      "CertificateSigned",
      "DeleteCertificate",
      "ExtendedTriggerMessage",
      "GetInstalledCertificateIds",
      "GetLog",
      "InstallCertificate",
      "SignedUpdateFirmware",
    ];

    const routes = [
      ...fromStation.map((action) => [action, "station", "csms"] as const),
      ...fromCsms.map((action) => [action, "csms", "station"] as const),
    ];

    it("allows each action from its sender", () => {
      for (const [action, sender, receiver] of routes) {
        expect(call("1.6", action, sender, receiver), action).toEqual({
          ok: true,
          value: undefined,
        });
      }
    });

    it("answers NotSupported to each action from the wrong sender", () => {
      for (const [action, sender, receiver] of routes) {
        expect(call("1.6", action, receiver, sender), action).toEqual({
          ok: false,
          error: {
            version: "1.6",
            action,
            frame: "call",
            reason: "direction-not-allowed",
            code: "NotSupported",
          },
        });
      }
    });
  });

  describe("bindings", () => {
    const soap = (version: Version, action: string, sender: ActionRole, receiver: ActionRole) =>
      authorizeUnchecked({ version, binding: "soap", action, frame: "call", sender, receiver });
    // The Security Whitepaper covers OCPP 1.6-J only (§1.4, ADR 0007).
    const jsonOnly = [
      ["LogStatusNotification", "station", "csms"],
      ["SecurityEventNotification", "station", "csms"],
      ["SignCertificate", "station", "csms"],
      ["SignedFirmwareStatusNotification", "station", "csms"],
      ["CertificateSigned", "csms", "station"],
      ["DeleteCertificate", "csms", "station"],
      ["ExtendedTriggerMessage", "csms", "station"],
      ["GetInstalledCertificateIds", "csms", "station"],
      ["GetLog", "csms", "station"],
      ["InstallCertificate", "csms", "station"],
      ["SignedUpdateFirmware", "csms", "station"],
    ] as const;

    it.each(jsonOnly)("refuses %s on 1.6 SOAP in both directions", (action, sender, receiver) => {
      const error = {
        version: "1.6",
        action,
        frame: "call",
        reason: "binding-not-supported",
        code: "NotSupported",
      };
      expect(soap("1.6", action, sender, receiver)).toEqual({ ok: false, error });
      expect(soap("1.6", action, receiver, sender)).toEqual({ ok: false, error });
    });

    it.each(jsonOnly)("allows %s on 1.6 JSON from its sender only", (action, sender, receiver) => {
      for (const binding of ["json", undefined]) {
        const input = { version: "1.6", binding, action, frame: "call" };
        expect(authorizeUnchecked({ ...input, sender, receiver }).ok).toBe(true);
        expect(authorizeUnchecked({ ...input, sender: receiver, receiver: sender })).toMatchObject({
          error: { reason: "direction-not-allowed" },
        });
      }
    });

    it("allows every other action of 1.2, 1.5 and 1.6 on SOAP, along its JSON routes", () => {
      const excluded: readonly string[] = jsonOnly.map(([action]) => action);
      const counts: Record<string, number> = {};
      for (const version of ["1.2", "1.5", "1.6"] as const) {
        const shared = entries(version).filter(([action]) => !excluded.includes(action));
        counts[version] = shared.length;
        for (const [action] of shared) {
          for (const [sender, receiver] of [
            ["station", "csms"],
            ["csms", "station"],
          ] as const) {
            expect(soap(version, action, sender, receiver), `${version} ${action}`).toEqual(
              call(version, action, sender, receiver),
            );
          }
        }
      }
      expect(counts).toEqual({ "1.2": 18, "1.5": 24, "1.6": 28 });
    });

    it("keeps the reverse direction and the unknown action refused on SOAP", () => {
      expect(soap("1.6", "Reset", "station", "csms")).toMatchObject({
        error: { reason: "direction-not-allowed", code: "NotSupported" },
      });
      for (const action of ["Unknown", "toString", "__proto__", "NotifyPeriodicEventStream"]) {
        expect(soap("1.6", action, "station", "csms"), action).toMatchObject({
          error: { reason: "unknown-action", code: "NotImplemented" },
        });
      }
    });

    it("throws a TypeError for a version without that binding, or an unknown binding", () => {
      const reset = { action: "Reset", frame: "call", sender: "csms", receiver: "station" };
      for (const version of ["2.0.1", "2.1"]) {
        expect(() => authorizeUnchecked({ ...reset, version, binding: "soap" })).toThrow(
          new TypeError(`OCPP ${version} has no "soap" binding`),
        );
        expect(authorizeUnchecked({ ...reset, version, binding: "json" }).ok).toBe(true);
      }
      for (const binding of [null, "SOAP", "xml", "toString", 1, {}]) {
        expect(
          () => authorizeUnchecked({ ...reset, version: "1.6", binding }),
          String(binding),
        ).toThrow(/^OCPP 1\.6 has no .* binding$/);
      }
    });

    it("throws a TypeError for a SEND frame on SOAP", () => {
      const heartbeat = { action: "Heartbeat", sender: "station", receiver: "csms" };
      for (const version of versions) {
        expect(
          () => authorizeUnchecked({ ...heartbeat, version, binding: "soap", frame: "send" }),
          version,
        ).toThrow(TypeError);
      }
    });
  });

  describe("SEND frames (2.1)", () => {
    const stream = {
      version: "2.1",
      action: "NotifyPeriodicEventStream",
      sender: "station",
      receiver: "csms",
    } as const;

    it("allows NotifyPeriodicEventStream as SEND from station to CSMS", () => {
      expect(authorizeAction({ ...stream, frame: "send" })).toEqual({ ok: true, value: undefined });
    });

    it("refuses NotifyPeriodicEventStream as CALL", () => {
      expect(authorizeAction({ ...stream, frame: "call" })).toEqual({
        ok: false,
        error: {
          version: "2.1",
          action: "NotifyPeriodicEventStream",
          frame: "call",
          reason: "wrong-frame",
          code: "NotSupported",
        },
      });
    });

    it("refuses a CALL action sent as SEND", () => {
      const result = authorizeAction({
        version: "2.1",
        action: "BootNotification",
        frame: "send",
        sender: "station",
        receiver: "csms",
      });
      expect(result.ok || result.error).toEqual({
        version: "2.1",
        action: "BootNotification",
        frame: "send",
        reason: "wrong-frame",
        code: "NotSupported",
      });
    });

    it("refuses NotifyPeriodicEventStream as SEND from CSMS to station", () => {
      const result = authorizeAction({
        ...stream,
        frame: "send",
        sender: "csms",
        receiver: "station",
      });
      expect(result.ok || result.error.reason).toBe("direction-not-allowed");
    });
  });

  describe("programmer errors", () => {
    const valid = {
      version: "2.0.1",
      action: "BootNotification",
      frame: "call",
      sender: "station",
      receiver: "csms",
    };

    it("throws a TypeError for a non-string action", () => {
      for (const action of [undefined, null, 1, {}, Symbol("x")]) {
        expect(() => authorizeUnchecked({ ...valid, action })).toThrow(TypeError);
      }
    });

    it("throws a TypeError for an unknown version, frame or role", () => {
      const cases: Record<string, unknown>[] = [
        { version: "2.2" },
        { version: "toString" },
        { version: 2 },
        { frame: "CALL" },
        { frame: "result" },
        { frame: 2 },
        { sender: "Station" },
        { sender: "toString" },
        { receiver: "cs" },
        { receiver: undefined },
      ];
      for (const override of cases) {
        expect(
          () => authorizeUnchecked({ ...valid, ...override }),
          JSON.stringify(override),
        ).toThrow(TypeError);
      }
    });

    it("throws a TypeError for a SEND frame before 2.1", () => {
      for (const version of ["1.2", "1.5", "1.6", "2.0.1"]) {
        expect(() => authorizeUnchecked({ ...valid, version, frame: "send" }), version).toThrow(
          TypeError,
        );
      }
    });
  });
});
