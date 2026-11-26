// A CSMS made of plain functions: no class, decorator or container. That the
// package has no runtime dependency is checked by scripts/check-boundaries.mjs.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  onCall,
  onCalls,
  rejectCall,
} from "../src/index.js";
import type { Session } from "../src/index.js";
import { at } from "./handler-peer.js";
import { offer16, offer21, unwrap } from "./session-peer.js";

/** What the functions below share, for all the stations. */
function createBackend(tokens: readonly string[]) {
  const stations = new Map<string, string>();
  return {
    boot: (identity: string, model: string) => void stations.set(identity, model),
    knows: (token: string) => tokens.includes(token),
    stations,
  };
}
type Backend = ReturnType<typeof createBackend>;

const serve16 = (session: Session<"1.6", "json", "csms">, backend: Backend) =>
  onCalls(session, {
    BootNotification({ chargePointModel }, { connection }) {
      backend.boot(connection.identity, chargePointModel);
      return { status: "Accepted", currentTime: at, interval: 300 };
    },
    Heartbeat: () => ({ currentTime: at }),
    Authorize: async ({ idTag }) => ({
      idTagInfo: { status: backend.knows(idTag) ? "Accepted" : "Invalid" },
    }),
    StatusNotification: ({ errorCode }) =>
      errorCode === "NoError" ? {} : rejectCall("GenericError", "Faults are not handled"),
  });

const serve21 = (session: Session<"2.1", "json", "csms">, backend: Backend) =>
  onCalls(session, {
    BootNotification({ chargingStation }, { connection }) {
      backend.boot(connection.identity, chargingStation.model);
      return { status: "Accepted", currentTime: at, interval: 300 };
    },
    Heartbeat: () => ({ currentTime: at }),
    Authorize: async ({ idToken }) => ({
      idTokenInfo: { status: backend.knows(idToken.idToken) ? "Accepted" : "Invalid" },
    }),
    StatusNotification: () => ({}),
  });

describe("a CSMS of plain functions", () => {
  it("serves a station of OCPP 1.6, and calls it back", async () => {
    const backend = createBackend(["TAG-1"]);
    const { station, csms } = unwrap(
      connectMemory(createStation({ offers: [offer16] }), createCsms({ offers: [offer16] }), {
        identity: "CP-16",
      }),
    );
    const stop = serve16(csms, backend);
    const boot = { chargePointVendor: "Example", chargePointModel: "M-16" };
    expect(await call(station, "BootNotification", boot)).toMatchObject({
      value: { status: "Accepted" },
    });
    expect([...backend.stations]).toEqual([["CP-16", "M-16"]]);
    expect(await call(station, "Heartbeat", {})).toMatchObject({ value: { currentTime: at } });
    for (const [idTag, status] of [
      ["TAG-1", "Accepted"],
      ["TAG-2", "Invalid"],
    ] as const) {
      expect(await call(station, "Authorize", { idTag })).toMatchObject({
        value: { idTagInfo: { status } },
      });
    }
    const available = { connectorId: 1, status: "Available" } as const;
    expect(
      await call(station, "StatusNotification", { ...available, errorCode: "NoError" }),
    ).toMatchObject({ ok: true });
    expect(
      await call(station, "StatusNotification", { ...available, errorCode: "GroundFailure" }),
    ).toMatchObject({ error: { kind: "remote", code: "GenericError" } });
    onCall(station, "Reset", ({ type }) => ({ status: type === "Soft" ? "Accepted" : "Rejected" }));
    expect(await call(csms, "Reset", { type: "Soft" })).toMatchObject({
      value: { status: "Accepted" },
    });
    stop();
    expect(await call(station, "Heartbeat", {})).toMatchObject({ error: { code: "NotSupported" } });
  });

  it("serves a station of OCPP 2.1", async () => {
    const backend = createBackend(["TAG-1"]);
    const { station, csms } = unwrap(
      connectMemory(createStation({ offers: [offer21] }), createCsms({ offers: [offer21] }), {
        identity: "CS-21",
      }),
    );
    const stop = serve21(csms, backend);
    const chargingStation = { vendorName: "Example", model: "M-21" };
    expect(
      await call(station, "BootNotification", { reason: "PowerUp", chargingStation }),
    ).toMatchObject({ value: { status: "Accepted" } });
    expect([...backend.stations]).toEqual([["CS-21", "M-21"]]);
    expect(await call(station, "Heartbeat", {})).toMatchObject({ value: { currentTime: at } });
    for (const [idToken, status] of [
      ["TAG-1", "Accepted"],
      ["TAG-2", "Invalid"],
    ] as const) {
      expect(
        await call(station, "Authorize", { idToken: { idToken, type: "Central" } }),
      ).toMatchObject({ value: { idTokenInfo: { status } } });
    }
    expect(
      await call(station, "StatusNotification", {
        timestamp: at,
        connectorStatus: "Available",
        evseId: 1,
        connectorId: 1,
      }),
    ).toMatchObject({ ok: true });
    stop();
    expect(await call(station, "Heartbeat", {})).toMatchObject({ error: { code: "NotSupported" } });
  });
});

describe("the sources of the package", () => {
  const root = new URL("../../../", import.meta.url);
  const read = (path: string) => readFileSync(new URL(path, root), "utf8");
  /** `code` without its comments and its texts. */
  const bare = (code: string) =>
    code.replace(
      /\/\*[^]*?\*\/|\/\/.*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g,
      "",
    );

  it.each(["tsconfig.json", "packages/sdk/tsconfig.build.json"])(
    "do not enable decorators in %s",
    (path) => {
      const { compilerOptions } = JSON.parse(read(path)) as { compilerOptions: object };
      expect(compilerOptions).not.toHaveProperty("experimentalDecorators");
      expect(compilerOptions).not.toHaveProperty("emitDecoratorMetadata");
    },
  );

  it("use no decorator", () => {
    expect(bare('/** @returns */ const a = "@b"; // @c\n@Injectable() class C {}')).toContain("@");
    expect(bare('/** @returns */ const a = "@b"; // @c\n')).not.toContain("@");
    const src = "packages/sdk/src/";
    const files = readdirSync(new URL(src, root), { recursive: true, encoding: "utf8" }).filter(
      (path) => path.endsWith(".ts"),
    );
    expect(files).toContain("rpc/session.ts");
    expect(files.filter((path) => bare(read(`${src}${path}`)).includes("@"))).toEqual([]);
  });
});
