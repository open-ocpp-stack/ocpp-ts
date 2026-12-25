import { describe, expect, it } from "vite-plus/test";
import { subprotocolOf, versionOfSubprotocol } from "../src/wire/index.js";
import type { Version } from "../src/model/index.js";
import { subprotocolsOf } from "../src/transports/websocket/core/subprotocol.js";
import { versions } from "./wire-versions.js";

describe("the subprotocol of a version", () => {
  // J16 §3.1.2 Table 1, J201 §3.1.2, J21 §3.1.2.
  it.each([
    ["1.2", "ocpp1.2"],
    ["1.5", "ocpp1.5"],
    ["1.6", "ocpp1.6"],
    ["2.0.1", "ocpp2.0.1"],
    ["2.1", "ocpp2.1"],
  ] as const)("maps %s and %s both ways", (version, token) => {
    expect(subprotocolOf(version)).toBe(token);
    expect(versionOfSubprotocol(token)).toBe(version);
  });

  it("is the token that the WebSocket transport offers, for every version", () => {
    expect(versions.map((version) => subprotocolOf(version))).toEqual(subprotocolsOf(versions));
  });

  it.each([
    ["ocpp2.0, which the SDK does not support", "ocpp2.0"],
    ["an empty string", ""],
    ["no subprotocol", undefined],
    ["a null header", null],
    ["another protocol", "mqtt"],
    ["another case", "OCPP1.6"],
    ["a version without its prefix", "1.6"],
    ["a list of tokens", "ocpp1.6, ocpp2.0.1"],
    ["a token with a space", " ocpp1.6"],
    ["the name of an inherited member", "toString"],
  ])("gives no version for %s", (_label, token) => {
    expect(versionOfSubprotocol(token)).toBeUndefined();
  });

  it.each(["2.0", "", "toString", undefined])("throws on the unknown version %s", (version) => {
    expect(() => subprotocolOf(version as unknown as Version)).toThrow(TypeError);
  });
});
