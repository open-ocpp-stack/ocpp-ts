import { describe, expect, it } from "vite-plus/test";
import type { Result } from "../src/index.js";
import { createCorrelation } from "../src/rpc/correlation.js";

interface PendingWrite {
  readonly raw: string;
  readonly end: () => void;
  readonly fail: (cause: unknown) => void;
}

type Read = Result<string, { readonly kind: "refused" }>;

/** A correlation whose writes the test ends itself. */
function open() {
  const writes: PendingWrite[] = [];
  const correlation = createCorrelation<string, string, { readonly kind: "refused" }>({
    write: (raw) => new Promise((end, fail) => writes.push({ raw, end, fail })),
  });
  const read: string[] = [];
  const reply =
    (value: string) =>
    (context: string): Read => {
      read.push(context);
      return { ok: true, value: `${context}:${value}` };
    };
  return { correlation, writes, read, reply };
}

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Whether `outcome` has ended by now. */
async function hasEnded(outcome: Promise<unknown>): Promise<boolean> {
  let ended = false;
  void outcome.then(() => {
    ended = true;
  });
  await settled();
  return ended;
}

describe("correlation of replies with CALLs", () => {
  it("writes a CALL at once and settles it by its id", async () => {
    const { correlation, writes, read, reply } = open();
    const operation = correlation.submit({ messageId: "1", raw: "text", context: "boot" });
    expect(operation.messageId).toBe("1");
    expect(writes.map(({ raw }) => raw)).toEqual(["text"]);
    writes[0]?.end();
    expect(await hasEnded(operation.outcome)).toBe(false);
    expect(correlation.receive("1", reply("done"))).toEqual({ kind: "settled" });
    await expect(operation.outcome).resolves.toEqual({ ok: true, value: "boot:done" });
    expect(read).toEqual(["boot"]);
  });

  it("gives the failure that the reply is read as", async () => {
    const { correlation } = open();
    const { outcome } = correlation.submit({ messageId: "1", raw: "text", context: "boot" });
    correlation.receive("1", () => ({ ok: false, error: { kind: "refused" } }));
    await expect(outcome).resolves.toEqual({ ok: false, error: { kind: "refused" } });
  });

  it("settles concurrent CALLs out of order, each with its own context", async () => {
    const { correlation, read, reply } = open();
    const [first, second, third] = ["1", "2", "3"].map(
      (messageId) =>
        correlation.submit({ messageId, raw: messageId, context: `context ${messageId}` }).outcome,
    );
    correlation.receive("3", reply("c"));
    correlation.receive("1", reply("a"));
    correlation.receive("2", reply("b"));
    expect(await Promise.all([first, second, third])).toEqual([
      { ok: true, value: "context 1:a" },
      { ok: true, value: "context 2:b" },
      { ok: true, value: "context 3:c" },
    ]);
    expect(read).toEqual(["context 3", "context 1", "context 2"]);
  });

  it("does not read a reply that no CALL waits for", async () => {
    const { correlation, read, reply } = open();
    const { outcome } = correlation.submit({ messageId: "1", raw: "text", context: "boot" });
    expect(correlation.receive("2", reply("other"))).toEqual({ kind: "unmatched" });
    expect(correlation.receive("toString", reply("other"))).toEqual({ kind: "unmatched" });
    expect(read).toEqual([]);
    expect(await hasEnded(outcome)).toBe(false);
  });

  it("does not settle a CALL twice on a duplicate reply", async () => {
    const { correlation, read, reply } = open();
    const { outcome } = correlation.submit({ messageId: "1", raw: "text", context: "boot" });
    correlation.receive("1", reply("first"));
    expect(correlation.receive("1", reply("second"))).toEqual({ kind: "unmatched" });
    expect(read).toEqual(["boot"]);
    await expect(outcome).resolves.toEqual({ ok: true, value: "boot:first" });
  });

  it("settles a CALL whose reply arrives before its write ends", async () => {
    const { correlation, writes, reply } = open();
    const { outcome } = correlation.submit({ messageId: "1", raw: "text", context: "boot" });
    expect(correlation.receive("1", reply("early"))).toEqual({ kind: "settled" });
    await expect(outcome).resolves.toEqual({ ok: true, value: "boot:early" });
    writes[0]?.end();
    await settled();
    await expect(outcome).resolves.toEqual({ ok: true, value: "boot:early" });
  });

  it("settles a CALL whose reply arrives during its write", async () => {
    const correlation = createCorrelation<string, string, never>({
      write: async () => {
        correlation.receive("1", (context) => ({ ok: true, value: context }));
      },
    });
    const { outcome } = correlation.submit({ messageId: "1", raw: "text", context: "boot" });
    await expect(outcome).resolves.toEqual({ ok: true, value: "boot" });
  });

  it("throws what reading a reply throws, and leaves its CALL in flight", async () => {
    const { correlation, reply } = open();
    const { outcome } = correlation.submit({ messageId: "1", raw: "text", context: "boot" });
    const error = new Error("unreadable");
    expect(() =>
      correlation.receive("1", () => {
        throw error;
      }),
    ).toThrow(error);
    expect(await hasEnded(outcome)).toBe(false);
    expect(correlation.receive("1", reply("readable"))).toEqual({ kind: "settled" });
    await expect(outcome).resolves.toEqual({ ok: true, value: "boot:readable" });
  });
});

describe("correlation over a transport that refuses a text", () => {
  const cause = new Error("The peer is gone");
  const transport = { ok: false, error: { kind: "transport", cause } };
  const refusals = [
    ["rejects", () => Promise.reject(cause)],
    [
      "throws",
      () => {
        throw cause;
      },
    ],
  ] as const;

  it.each(refusals)("ends a CALL when the write %s", async (_, write) => {
    const correlation = createCorrelation<string, string, never>({ write });
    const operation = correlation.submit({ messageId: "1", raw: "text", context: "boot" });
    await expect(operation.outcome).resolves.toEqual(transport);
    const late = correlation.receive("1", (context) => ({ ok: true, value: context }));
    expect(late).toEqual({ kind: "unmatched" });
  });

  it.each(refusals)("ends a posted text when the write %s", async (_, write) => {
    const correlation = createCorrelation<string, string, never>({ write });
    const written: string[] = [];
    const { outcome } = correlation.post({ raw: "text", written: () => written.push("text") });
    await expect(outcome).resolves.toEqual(transport);
    expect(written).toEqual([]);
  });

  it("keeps the outcome of a CALL whose write rejects after its reply", async () => {
    const { correlation, writes, reply } = open();
    const { outcome } = correlation.submit({ messageId: "1", raw: "text", context: "boot" });
    correlation.receive("1", reply("done"));
    writes[0]?.fail(cause);
    await settled();
    await expect(outcome).resolves.toEqual({ ok: true, value: "boot:done" });
  });

  it("does not end another CALL with its late rejection", async () => {
    const { correlation, writes, reply } = open();
    correlation.submit({ messageId: "1", raw: "text", context: "boot" });
    correlation.receive("1", reply("done"));
    const { outcome } = correlation.submit({ messageId: "1", raw: "again", context: "again" });
    writes[0]?.fail(cause);
    expect(await hasEnded(outcome)).toBe(false);
    expect(correlation.receive("1", reply("done"))).toEqual({ kind: "settled" });
    await expect(outcome).resolves.toEqual({ ok: true, value: "again:done" });
  });

  it("ends each of two CALLs in flight with one id when its own write fails", async () => {
    const { correlation, writes, reply } = open();
    const [first, second] = ["first", "second"].map(
      (context) => correlation.submit({ messageId: "1", raw: context, context }).outcome,
    );
    writes[0]?.fail(cause);
    expect(await hasEnded(first!)).toBe(true);
    await expect(first).resolves.toEqual(transport);
    expect(await hasEnded(second!)).toBe(false);
    expect(correlation.receive("1", reply("done"))).toEqual({ kind: "settled" });
    await expect(second).resolves.toEqual({ ok: true, value: "second:done" });
  });
});

describe("correlation of written texts", () => {
  it("tells that a CALL was written once its write has ended", async () => {
    const { correlation, writes } = open();
    const written: string[] = [];
    correlation.submit({
      messageId: "1",
      raw: "text",
      context: "boot",
      written: () => written.push("1"),
    });
    await settled();
    expect(written).toEqual([]);
    writes[0]?.end();
    await settled();
    expect(written).toEqual(["1"]);
  });

  it.each([
    ["a reply", { raw: "reply" }],
    ["a SEND", { raw: "send", messageId: "1" }],
  ])("posts %s and correlates nothing with it", async (_, message) => {
    const { correlation, writes, reply } = open();
    const written: string[] = [];
    const { outcome } = correlation.post({ ...message, written: () => written.push("yes") });
    expect(writes.map(({ raw }) => raw)).toEqual([message.raw]);
    expect(await hasEnded(outcome)).toBe(false);
    writes[0]?.end();
    await expect(outcome).resolves.toEqual({ ok: true, value: undefined });
    expect(written).toEqual(["yes"]);
    expect(correlation.receive("1", reply("done"))).toEqual({ kind: "unmatched" });
  });
});
