// The bounded reader of an HTTP body, shared by the Lab and the SOAP channel.
import { describe, expect, it } from "vite-plus/test";
import { discardBody, readBoundedBody } from "../src/rpc/transport.js";

const signal = () => new AbortController().signal;

/** A stream of `chunks`, closed after them unless `open`, which counts its cancels. */
function streamOf(chunks: unknown[], open = false) {
  let cancelled = 0;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk as Uint8Array);
      if (!open) controller.close();
    },
    cancel() {
      cancelled += 1;
    },
  });
  return { stream, cancelled: () => cancelled };
}

describe("readBoundedBody", () => {
  it("reads a body whole, and a null one as empty", async () => {
    const { stream } = streamOf([new Uint8Array([1, 2]), new Uint8Array([3])]);
    expect(await readBoundedBody(stream, 3, signal())).toEqual(new Uint8Array([1, 2, 3]));
    expect(stream.locked).toBe(false);
    expect(await readBoundedBody(null, 3, signal())).toEqual(new Uint8Array());
  });

  it("cancels a body past its bound, and releases the reader", async () => {
    const body = streamOf([new Uint8Array([1, 2]), new Uint8Array([3, 4])], true);
    expect(await readBoundedBody(body.stream, 3, signal())).toBe("too-large");
    expect(body.cancelled()).toBe(1);
    expect(body.stream.locked).toBe(false);
  });

  it("refuses a chunk that is no Uint8Array", async () => {
    const body = streamOf(["text"], true);
    const read = await readBoundedBody(body.stream, 10, signal());
    expect(read).toMatchObject({ cause: expect.any(TypeError) });
    expect(body.cancelled()).toBe(1);
  });

  it("ends a body whose signal aborted, before or during the read", async () => {
    const before = new AbortController();
    before.abort();
    const body = streamOf([new Uint8Array([1])]);
    expect(await readBoundedBody(body.stream, 10, before.signal)).toBe("ended");
    const during = new AbortController();
    const pending = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) });
    const read = readBoundedBody(pending, 10, during.signal);
    during.abort();
    expect(await read).toBe("ended");
  });

  it("tells a locked stream as a cause, and never throws", async () => {
    const { stream } = streamOf([new Uint8Array([1])]);
    stream.getReader();
    expect(await readBoundedBody(stream, 10, signal())).toMatchObject({
      cause: expect.any(TypeError),
    });
    expect(() => discardBody(stream)).not.toThrow();
    expect(() => discardBody(null)).not.toThrow();
  });
});
