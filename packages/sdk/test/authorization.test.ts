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
        if (version === "1.6") {
          // OCPP 1.6 has no Local Controller role.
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
          "wrong-frame": "NotSupported",
          "direction-not-allowed": "NotSupported",
        });
      });
    });
  }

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

    it("allows each action from its sender", () => {
      for (const action of fromStation) {
        expect(call("1.6", action, "station", "csms"), action).toEqual({
          ok: true,
          value: undefined,
        });
      }
      for (const action of fromCsms) {
        expect(call("1.6", action, "csms", "station"), action).toEqual({
          ok: true,
          value: undefined,
        });
      }
    });

    it("answers NotSupported to each action from the wrong sender", () => {
      for (const [action, sender, receiver] of [
        ...fromStation.map((action) => [action, "csms", "station"] as const),
        ...fromCsms.map((action) => [action, "station", "csms"] as const),
      ]) {
        expect(call("1.6", action, sender, receiver), action).toEqual({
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
        { version: "1.5" },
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
      for (const version of ["1.6", "2.0.1"]) {
        expect(() => authorizeUnchecked({ ...valid, version, frame: "send" }), version).toThrow(
          TypeError,
        );
      }
    });
  });
});
