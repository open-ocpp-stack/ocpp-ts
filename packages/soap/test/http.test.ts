// The HTTP answers of the SOAP endpoints.
import { describe, expect, it } from "vite-plus/test";
import { decodeSoap } from "../src/index.js";
import { admit, faultAnswer } from "../src/http.js";
import { dialect } from "../src/v16.js";

describe("faultAnswer", () => {
  it("drops a peer value the encoder refuses, never the Fault", () => {
    const answer = faultAnswer("Sender", "refused", { relatesTo: "", problemAction: "" });
    expect(answer.status).toBe(400);
    const read = decodeSoap(dialect, answer.body, { role: "station" });
    expect(read).toMatchObject({ ok: true, value: { kind: "fault", addressing: {} } });
    const related = faultAnswer("Receiver", "refused", { relatesTo: "urn:a", problemAction: "" });
    expect(decodeSoap(dialect, related.body, { role: "station" })).toMatchObject({
      ok: true,
      value: { addressing: { relatesTo: "urn:a" } },
    });
  });

  it("throws on a reason of its own the encoder refuses", () => {
    expect(() => faultAnswer("Sender", "\u0000")).toThrow("could not be encoded");
  });
});

describe("admit", () => {
  it("cancels a body declared too large, even one whose cancel fails", async () => {
    let cancelled = 0;
    const answer = await admit(
      {
        method: "POST",
        headers: {
          get: (name) =>
            ({ "content-type": "application/soap+xml", "content-length": "10" })[name] ?? null,
        },
        body: {
          cancel: () => {
            cancelled += 1;
            return Promise.reject(new Error("locked"));
          },
        } as never,
      },
      { authenticate: () => ({}), maxBytes: 9, role: "csms", dialect },
    );
    expect(answer).toMatchObject({ status: 413 });
    expect(cancelled).toBe(1);
  });
});
