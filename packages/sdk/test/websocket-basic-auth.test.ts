// The HTTP Basic `Authorization` header of the security profiles 1 and 2,
// built from bytes and read back (#26).
import { describe, expect, it } from "vite-plus/test";

import {
  decodeBasicAuthorization,
  encodeBasicAuthorization,
} from "../src/transports/websocket/core/basic-auth.js";

const hex = (bytes: Uint8Array): string =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (text: string): Uint8Array =>
  Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

// J16 §6.2.2 (1.6): identity AL1000, key 0001020304050607FFFFFFFFFFFFFFFFFFFFFFFF.
const KEY = "0001020304050607FFFFFFFFFFFFFFFFFFFFFFFF";
const HEADER = "Basic QUwxMDAwOgABAgMEBQYH////////////////";

describe("encodeBasicAuthorization", () => {
  it("encodes the raw bytes of the J16 §6.2.2 example", () => {
    expect(encodeBasicAuthorization("AL1000", fromHex(KEY))).toBe(HEADER);
  });

  it("encodes the username as UTF-8", () => {
    const header = encodeBasicAuthorization("é", new TextEncoder().encode("p"));
    expect(header).toBe(`Basic ${btoa("Ã©:p")}`);
  });
});

describe("decodeBasicAuthorization", () => {
  it("decodes the J16 §6.2.2 example to the identity and the raw key", () => {
    const decoded = decodeBasicAuthorization(HEADER);
    expect(decoded?.username).toBe("AL1000");
    expect(hex(decoded?.password ?? new Uint8Array())).toBe(KEY.toLowerCase());
  });

  it("splits at the first colon: the key may hold 0x3A", () => {
    const key = fromHex("3a3a00ff3a");
    const decoded = decodeBasicAuthorization(encodeBasicAuthorization("CP1", key));
    expect(decoded?.username).toBe("CP1");
    expect(hex(decoded?.password ?? new Uint8Array())).toBe("3a3a00ff3a");
  });

  it("takes the scheme in any case", () => {
    expect(decodeBasicAuthorization(HEADER.replace("Basic", "bAsIc"))?.username).toBe("AL1000");
  });

  it.each([
    ["another scheme", "Bearer QUwxMDAwOg=="],
    ["no credentials", "Basic "],
    ["no colon", `Basic ${btoa("AL1000")}`],
    ["not base64", "Basic QUwx*DAwOg=="],
    ["a username that is not UTF-8", `Basic ${btoa("ÿ:key")}`],
  ])("gives undefined for %s", (_case, header) => {
    expect(decodeBasicAuthorization(header)).toBeUndefined();
  });
});
