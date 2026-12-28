// The handshake of a WebSocket connection, before any session (ADR 0016): the
// subprotocol that gives the version, and the station identity of the path.
import { describe, expect, it } from "vite-plus/test";

import type { Version } from "../src/index.js";
import { identityKey } from "../src/rpc/identity-key.js";
import {
  decodeIdentity,
  encodeIdentity,
  encodeStationIdentity,
} from "../src/transports/websocket/core/identity.js";
import {
  checkSelected,
  selectSubprotocol,
  subprotocolsOf,
} from "../src/transports/websocket/core/subprotocol.js";

const offers = <V extends Version>(...versions: V[]) => versions.map((version) => ({ version }));

describe("the subprotocol a CSMS selects", () => {
  it("is the first offer of the station that the CSMS offers too", () => {
    const csms = offers("1.6", "2.0.1", "2.1");
    expect(selectSubprotocol(["ocpp2.0.1", "ocpp2.1"], csms)).toEqual({
      ok: true,
      value: { subprotocol: "ocpp2.0.1", offer: csms[1] },
    });
    expect(selectSubprotocol(["ocpp2.1", "ocpp1.6"], offers("1.6", "2.1"))).toMatchObject({
      ok: true,
      value: { subprotocol: "ocpp2.1", offer: { version: "2.1" } },
    });
  });

  it("follows the order of the station, not that of the CSMS", () => {
    expect(selectSubprotocol(["ocpp1.6", "ocpp2.1"], offers("2.1", "1.6"))).toMatchObject({
      ok: true,
      value: { subprotocol: "ocpp1.6" },
    });
  });

  it("skips the tokens it does not know", () => {
    expect(
      selectSubprotocol(["ocpp1.5", "OCPP1.6", "ocpp2.0", "ocpp2.1"], offers("1.6", "2.1")),
    ).toMatchObject({ ok: true, value: { subprotocol: "ocpp2.1" } });
  });

  it("is absent when the station offered none", () => {
    expect(selectSubprotocol([], offers("1.6"))).toEqual({
      ok: false,
      error: { kind: "subprotocol-absent" },
    });
  });

  it("is a mismatch, with what was offered, when none is acceptable", () => {
    const result = selectSubprotocol(["ocpp1.5", "ocpp2.0.1"], offers("1.6", "2.1"));
    expect(result).toEqual({
      ok: false,
      error: { kind: "subprotocol-mismatch", offered: ["ocpp1.5", "ocpp2.0.1"] },
    });
    // Never a default version.
    expect(selectSubprotocol(["ocpp1.6"], offers())).toMatchObject({ ok: false });
  });

  it("keeps at most 8 offered tokens, each a token of at most 32 characters", () => {
    const many = Array.from({ length: 100 }, (_, index) => "chat" + index);
    expect(selectSubprotocol(many, offers("1.6"))).toEqual({
      ok: false,
      error: { kind: "subprotocol-mismatch", offered: many.slice(0, 8) },
    });
    const long = "a".repeat(10_000);
    const offered = [
      long,
      "a".repeat(33),
      "a".repeat(32),
      "bad token",
      "xé",
      "v1.0!#$%&'*+-.^_`|~",
    ];
    expect(selectSubprotocol(offered, offers("1.6"))).toEqual({
      ok: false,
      error: {
        kind: "subprotocol-mismatch",
        offered: ["a".repeat(32), "v1.0!#$%&'*+-.^_`|~"],
      },
    });
  });

  it("keeps a copy of what was offered", () => {
    const offered = ["ocpp1.5"];
    const result = selectSubprotocol(offered, offers("1.6"));
    offered.push("ocpp1.6");
    expect(result).toMatchObject({ error: { offered: ["ocpp1.5"] } });
  });

  it("has a token for each version, those of J16 §3.1.2 for 1.2 and 1.5 (#90)", () => {
    expect(subprotocolsOf(["1.2", "1.5", "1.6", "2.0.1", "2.1"])).toEqual([
      "ocpp1.2",
      "ocpp1.5",
      "ocpp1.6",
      "ocpp2.0.1",
      "ocpp2.1",
    ]);
  });

  it("selects ocpp1.5 or ocpp1.2 as any other token, in the station's order", () => {
    const result = selectSubprotocol(["ocpp1.5", "ocpp1.2"], offers("1.2", "1.5"));
    expect(result).toMatchObject({ ok: true, value: { subprotocol: "ocpp1.5" } });
    expect(checkSelected("ocpp1.2", offers("1.2", "1.5"))).toMatchObject({
      ok: true,
      value: { version: "1.2" },
    });
    expect(checkSelected("ocpp1.6", offers("1.2", "1.5"))).toEqual({
      ok: false,
      error: { kind: "subprotocol-mismatch", offered: ["ocpp1.2", "ocpp1.5"], selected: "ocpp1.6" },
    });
  });
});

describe("the subprotocol a server selected, on the station side", () => {
  it("gives the offer of a token the station offered", () => {
    const station = offers("2.1", "2.0.1");
    expect(checkSelected("ocpp2.0.1", station)).toEqual({ ok: true, value: station[1] });
  });

  it("is absent when the server selected none", () => {
    for (const selected of [undefined, ""]) {
      expect(checkSelected(selected, offers("1.6"))).toEqual({
        ok: false,
        error: { kind: "subprotocol-absent" },
      });
    }
  });

  it("is a mismatch when the station did not offer it, or it is unknown", () => {
    expect(checkSelected("ocpp2.1", offers("1.6"))).toEqual({
      ok: false,
      error: { kind: "subprotocol-mismatch", offered: ["ocpp1.6"], selected: "ocpp2.1" },
    });
    expect(checkSelected("ocpp1.5", offers("1.6", "2.1"))).toEqual({
      ok: false,
      error: { kind: "subprotocol-mismatch", offered: ["ocpp1.6", "ocpp2.1"], selected: "ocpp1.5" },
    });
  });
});

describe("the station identity of a path", () => {
  it("is the last segment, percent-decoded", () => {
    expect(decodeIdentity("/ocpp/RDAM%7C123", "2.0.1")).toEqual({ ok: true, value: "RDAM|123" });
    expect(decodeIdentity("/ocpp/v16/RDAM%20123", "1.6")).toEqual({ ok: true, value: "RDAM 123" });
    expect(decodeIdentity("CP-1", "2.1")).toEqual({ ok: true, value: "CP-1" });
  });

  it("is keyed in ASCII lowercase on every version, by default", () => {
    expect(identityKey("RDAM|12-Az", "1.6")).toBe("rdam|12-az");
    expect(identityKey("RDAM|12-Az", "2.0.1")).toBe("rdam|12-az");
    // U+212A KELVIN SIGN, which Unicode lowercases to "k": refused from 2.0.1
    // before any key, and kept apart from "k" on 1.6, which accepts it.
    expect(decodeIdentity("/%E2%84%AA", "2.0.1")).toMatchObject({ ok: false });
    expect(decodeIdentity("/%E2%84%AA", "1.6")).toEqual({ ok: true, value: "K" });
    expect(identityKey("K", "1.6")).toBe("K");
  });

  it("keeps its case under identityCase sensitive, except on 2.x", () => {
    for (const version of ["1.2", "1.5", "1.6"] as const) {
      expect(identityKey("RDAM|12-Az", version, "sensitive")).toBe("RDAM|12-Az");
      expect(identityKey("RDAM|12-Az", version, "insensitive")).toBe("rdam|12-az");
    }
    expect(identityKey("RDAM|12-Az", "2.0.1", "sensitive")).toBe("rdam|12-az");
    expect(identityKey("RDAM|12-Az", "2.1", "sensitive")).toBe("rdam|12-az");
  });

  it("leaves out the query and the fragment", () => {
    expect(decodeIdentity("/ocpp/CP1?token=secret", "1.6")).toEqual({ ok: true, value: "CP1" });
    expect(decodeIdentity("/ocpp/CP1#part", "1.6")).toEqual({ ok: true, value: "CP1" });
  });

  it("keeps a plus sign, which is no space in a path", () => {
    expect(decodeIdentity("/CP+1", "2.0.1")).toEqual({ ok: true, value: "CP+1" });
  });

  it("is missing when the last segment is empty", () => {
    for (const path of ["", "/", "/ocpp/", "/ocpp/?id=CP1"]) {
      expect(decodeIdentity(path, "1.6")).toEqual({
        ok: false,
        error: { kind: "identity", reason: "missing" },
      });
    }
  });

  it("is malformed on an invalid percent sequence or invalid UTF-8", () => {
    for (const path of ["/CP%", "/CP%2", "/CP%zz", "/CP%C3", "/CP%FF"]) {
      expect(decodeIdentity(path, "1.6")).toEqual({
        ok: false,
        error: { kind: "identity", reason: "malformed" },
      });
    }
  });

  it("is malformed as a dot segment, on every version", () => {
    for (const version of ["1.6", "2.0.1", "2.1"] as const) {
      for (const path of ["/ocpp/.", "/ocpp/..", "/ocpp/%2e", "/ocpp/%2E%2e", "/ocpp/.%2E"]) {
        expect(decodeIdentity(path, version)).toEqual({
          ok: false,
          error: { kind: "identity", reason: "malformed" },
        });
      }
      expect(decodeIdentity("/ocpp/...", version)).toMatchObject({ ok: true, value: "..." });
    }
  });

  it("takes any character on 1.6, with no bound on its length", () => {
    const long = "é:".repeat(100);
    expect(decodeIdentity("/" + encodeURIComponent(long), "1.6")).toEqual({
      ok: true,
      value: long,
    });
  });

  it("is an identifierString without a colon from 2.0.1", () => {
    const valid = "azAZ09*-_=+|@.";
    for (const version of ["2.0.1", "2.1"] as const) {
      expect(decodeIdentity("/" + encodeURIComponent(valid), version)).toEqual({
        ok: true,
        value: valid,
      });
      for (const invalid of ["CP:1", "CP 1", "CP/1", "é", "CP#1"]) {
        expect(decodeIdentity("/" + encodeURIComponent(invalid), version)).toEqual({
          ok: false,
          error: { kind: "identity", reason: "malformed" },
        });
      }
    }
  });

  it("has at most 48 characters from 2.0.1", () => {
    for (const version of ["2.0.1", "2.1"] as const) {
      expect(decodeIdentity("/" + "a".repeat(48), version)).toMatchObject({ ok: true });
      expect(decodeIdentity("/" + "a".repeat(49), version)).toEqual({
        ok: false,
        error: { kind: "identity", reason: "too-long" },
      });
    }
  });

  it("has at most the maximum a 1.6 listener opts into, in UTF-16 code units once decoded", () => {
    const tooLong = { ok: false, error: { kind: "identity", reason: "too-long" } };
    expect(decodeIdentity("/" + "a".repeat(8), "1.6", 8)).toEqual({
      ok: true,
      value: "a".repeat(8),
    });
    expect(decodeIdentity("/" + "a".repeat(9), "1.6", 8)).toEqual(tooLong);
    // Counted after percent-decoding: 24 characters on the wire, 8 identity units.
    expect(decodeIdentity("/" + "%41".repeat(8), "1.6", 8)).toEqual({
      ok: true,
      value: "A".repeat(8),
    });
    // U+212A KELVIN SIGN: three UTF-8 bytes, nine wire characters, one UTF-16 unit.
    const kelvin = encodeURIComponent("K");
    expect(decodeIdentity("/" + kelvin.repeat(8), "1.6", 8)).toMatchObject({ ok: true });
    expect(decodeIdentity("/" + kelvin.repeat(9), "1.6", 8)).toEqual(tooLong);
    // U+1F600, outside the BMP: two UTF-16 units.
    expect(decodeIdentity("/" + encodeURIComponent("\u{1F600}").repeat(4), "1.6", 8)).toMatchObject(
      { ok: true },
    );
    expect(decodeIdentity("/a" + encodeURIComponent("\u{1F600}").repeat(4), "1.6", 8)).toEqual(
      tooLong,
    );
    // The other refusals come first.
    expect(decodeIdentity("/ocpp/..", "1.6", 1)).toEqual({
      ok: false,
      error: { kind: "identity", reason: "malformed" },
    });
    // Infinity, as no maximum, bounds nothing.
    const long = "a".repeat(4096);
    expect(decodeIdentity("/" + long, "1.6", Number.POSITIVE_INFINITY)).toEqual({
      ok: true,
      value: long,
    });
  });

  it("keeps its 48 characters from 2.0.1, whatever the 1.6 maximum", () => {
    for (const version of ["2.0.1", "2.1"] as const) {
      expect(decodeIdentity("/" + "a".repeat(48), version, 8)).toMatchObject({ ok: true });
      expect(decodeIdentity("/" + "a".repeat(49), version, 100)).toEqual({
        ok: false,
        error: { kind: "identity", reason: "too-long" },
      });
    }
  });
});

describe("encodeStationIdentity", () => {
  const refused = (reason: string) => ({ ok: false, error: { kind: "identity", reason } });

  it("takes 48 characters and no colon from 2.0.1, and any on the versions before", () => {
    const [longest, tooLong] = ["a".repeat(48), "a".repeat(49)];
    for (const version of ["2.0.1", "2.1"] as const) {
      expect(encodeStationIdentity(longest, [version])).toEqual({ ok: true, value: longest });
      expect(encodeStationIdentity(tooLong, [version])).toEqual(refused("too-long"));
      expect(encodeStationIdentity("CP:1", [version])).toEqual(refused("malformed"));
    }
    for (const version of ["1.2", "1.5", "1.6"] as const) {
      expect(encodeStationIdentity(tooLong, [version])).toEqual({ ok: true, value: tooLong });
      expect(encodeStationIdentity("CP:1", [version])).toEqual({ ok: true, value: "CP%3A1" });
    }
  });

  it("refuses for every version what one of them refuses, with the first failure", () => {
    expect(encodeStationIdentity("CP:1", ["1.6", "2.1"])).toEqual(refused("malformed"));
    expect(encodeStationIdentity("CP:1", ["2.1", "1.6"])).toEqual(refused("malformed"));
    expect(encodeStationIdentity("CP1", ["2.1", "1.6"])).toEqual({ ok: true, value: "CP1" });
    expect(encodeStationIdentity("", ["1.6", "2.1"])).toEqual(refused("missing"));
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a version alone", "1.6"],
    ["an object with a length", { 0: "1.6", length: 1 }],
    ["a set", new Set(["1.6"])],
  ])("throws on versions that are no list: %s", (_, versions) => {
    const check = () => encodeStationIdentity("CP1", versions as never);
    expect(check).toThrow(new TypeError("The versions of an identity are a list"));
  });

  it.each([
    ["undefined", [undefined]],
    ["null", [null]],
    ["a hole", Array(1)],
    ["a list", [["1.6"]]],
    ["one after a valid version", ["1.6", undefined]],
  ])("throws on a list with an entry that is no version: %s", (_, versions) => {
    // Before the identity is checked: an invalid one hides no invalid entry.
    for (const identity of ["CP1", ""]) {
      const check = () => encodeStationIdentity(identity, versions as never);
      expect(check).toThrow(/^Unknown OCPP version/);
      expect(check).toThrow(TypeError);
    }
  });

  it("throws without a version, or with an unknown one", () => {
    expect(() => encodeStationIdentity("CP1", [])).toThrow(TypeError);
    for (const version of ["OCPP-1.6J", "2.0", "toString", undefined]) {
      expect(() => encodeStationIdentity("", ["1.6", version as never])).toThrow(TypeError);
    }
  });
});

describe("the path segment of a station identity", () => {
  it("is percent-encoded", () => {
    expect(encodeIdentity("RDAM 123", "1.6")).toEqual({ ok: true, value: "RDAM%20123" });
    expect(encodeIdentity("RDAM|123", "2.0.1")).toEqual({ ok: true, value: "RDAM%7C123" });
    expect(encodeIdentity("a/b?c#d", "1.6")).toEqual({ ok: true, value: "a%2Fb%3Fc%23d" });
  });

  it("decodes back to the identity", () => {
    for (const identity of ["RDAM 123", "é:/%", "CP+1"]) {
      const encoded = encodeIdentity(identity, "1.6");
      expect(encoded.ok && decodeIdentity("/ocpp/" + encoded.value, "1.6")).toEqual({
        ok: true,
        value: identity,
      });
    }
  });

  it("is refused for an identity the CSMS would refuse", () => {
    expect(encodeIdentity("", "1.6")).toEqual({
      ok: false,
      error: { kind: "identity", reason: "missing" },
    });
    expect(encodeIdentity("CP\uD800", "1.6")).toEqual({
      ok: false,
      error: { kind: "identity", reason: "malformed" },
    });
    for (const version of ["1.6", "2.0.1", "2.1"] as const) {
      for (const identity of [".", ".."]) {
        expect(encodeIdentity(identity, version)).toEqual({
          ok: false,
          error: { kind: "identity", reason: "malformed" },
        });
      }
    }
    expect(encodeIdentity("CP:1", "2.1")).toEqual({
      ok: false,
      error: { kind: "identity", reason: "malformed" },
    });
    expect(encodeIdentity("a".repeat(49), "2.0.1")).toEqual({
      ok: false,
      error: { kind: "identity", reason: "too-long" },
    });
  });
});
