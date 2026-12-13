// Callback addresses (ADR 0019, D3): normalization and the allowlist helper.
import { describe, expect, it } from "vite-plus/test";
import { callbackAllowlist, normalizeCallback } from "../src/callbacks.js";

describe("normalizeCallback", () => {
  it.each([
    ["https://Station.Example:443/ocpp/../cp", "https://station.example/cp"],
    ["https://station.example", "https://station.example/"],
    ["https://station.example/ocpp?x=1", "https://station.example/ocpp?x=1"],
    ["https://10.0.0.7:8443/ocpp", "https://10.0.0.7:8443/ocpp"],
    ["https:station.example/ocpp", "https://station.example/ocpp"],
  ])("serializes %s as %s", (text, href) => {
    expect(normalizeCallback(text)).toEqual({ ok: true, value: href });
  });

  it.each([
    ["not a URL", "malformed"],
    ["/relative", "malformed"],
    ["https://user:secret@station.example/", "malformed"],
    ["https://@station.example/", "malformed"],
    ["https://station.example/#", "malformed"],
    ["https://station.example/#part", "malformed"],
    ["http://station.example/", "scheme"],
    ["ftp://station.example/", "scheme"],
    ["file:///etc/passwd", "scheme"],
    ["javascript:alert(1)", "scheme"],
  ])("refuses %s as %s", (text, error) => {
    expect(normalizeCallback(text)).toEqual({ ok: false, error });
  });

  it("takes http only when allowed", () => {
    expect(normalizeCallback("http://station.example/", { allowInsecureHttp: true })).toEqual({
      ok: true,
      value: "http://station.example/",
    });
    expect(normalizeCallback("ftp://x/", { allowInsecureHttp: true })).toEqual({
      ok: false,
      error: "scheme",
    });
    expect(normalizeCallback(1 as never)).toEqual({ ok: false, error: "malformed" });
  });
});

describe("callbackAllowlist", () => {
  const policy = callbackAllowlist([
    "https://a.example",
    { origin: "https://b.example:8443/", pathPrefix: "/ocpp" },
  ]);
  const exact = callbackAllowlist([{ origin: "https://b.example:8443", path: "/ocpp/cp1" }]);

  it.each([
    ["https://a.example/anything", true],
    ["https://a.example:443/", true],
    ["https://a.example.evil/", false],
    ["http://a.example/", false],
    ["https://a.example:444/", false],
    ["https://b.example:8443/ocpp", true],
    ["https://b.example:8443/ocpp/cp1", true],
    ["https://b.example:8443/ocppx", false],
    ["https://b.example/ocpp", false],
    ["not a URL", false],
  ])("decides %s: %s", (url, accepted) => {
    expect(policy("CP1", url)).toBe(accepted);
  });

  it.each([
    [["https://a.example/path"]],
    [["https://a.example?q"]],
    [["https://u@a.example"]],
    [["not a URL"]],
    [[{ origin: 1 }]],
    [[{ origin: "https://a.example", pathPrefix: "ocpp" }]],
    [[null]],
  ])("refuses the entries %j", (entries) => {
    expect(() => callbackAllowlist(entries as never)).toThrow(TypeError);
  });

  it("keeps a prefix with its trailing slash to its segments", () => {
    const slashed = callbackAllowlist([{ origin: "https://c.example", pathPrefix: "/ocpp/" }]);
    expect(slashed("CP1", "https://c.example/ocpp/cp1")).toBe(true);
    expect(slashed("CP1", "https://c.example/ocpp/")).toBe(true);
    expect(slashed("CP1", "https://c.example/ocpp")).toBe(false);
  });

  it.each([
    // An encoded separator, dot or backslash a proxy or the station may decode.
    "https://b.example:8443/ocpp/..%2Fadmin",
    "https://b.example:8443/ocpp%2F..%2Fadmin",
    "https://b.example:8443/ocpp/%2e%2e%2fadmin",
    "https://b.example:8443/ocpp/%5C..%5Cadmin",
    "https://b.example:8443/ocpp/%252e%252e/admin",
    // Path parameters, and an empty segment some servers merge.
    "https://b.example:8443/ocpp;jsessionid=1/cp1",
    "https://b.example:8443/ocpp/cp1;x",
    "https://b.example:8443/ocpp//cp1",
  ])("refuses the ambiguous path of %s under a path rule", (url) => {
    expect(policy("CP1", url)).toBe(false);
    expect(exact("CP1", url)).toBe(false);
  });

  it.each([
    ["https://b.example:8443/ocpp/cp1", true],
    ["https://b.example:8443/ocpp/x/../cp1", true],
    ["https://b.example:8443/ocpp/cp1/", false],
    ["https://b.example:8443/ocpp/cp1/x", false],
    ["https://b.example:8443/ocpp/cp2", false],
    ["https://b.example:8443/ocpp", false],
  ])("decides %s against an exact path: %s", (url, accepted) => {
    expect(exact("CP1", url)).toBe(accepted);
  });

  it("leaves the path of an origin without a path rule to the transport's rules", () => {
    expect(policy("CP1", "https://a.example/x;y/%2F")).toBe(true);
  });

  it("accepts the same addresses for every identity: it binds none to a station", () => {
    expect(exact("CP2", "https://b.example:8443/ocpp/cp1")).toBe(true);
  });

  it.each([
    [[{ origin: "https://a.example", path: "/a", pathPrefix: "/a" }]],
    [[{ origin: "https://a.example", path: "a" }]],
    [[{ origin: "https://a.example", path: "" }]],
    [[{ origin: "https://a.example", path: "/a%2Fb" }]],
    [[{ origin: "https://a.example", pathPrefix: "/a;b" }]],
    [[{ origin: "https://a.example", pathPrefix: "//a" }]],
    [[{ origin: "https://a.example", path: 1 }]],
  ])("refuses the path rules %j", (entries) => {
    expect(() => callbackAllowlist(entries as never)).toThrow(TypeError);
  });

  it("refuses anything but an array", () => {
    expect(() => callbackAllowlist("https://a.example" as never)).toThrow(TypeError);
  });
});
