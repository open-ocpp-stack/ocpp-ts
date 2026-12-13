// Bounded reading of an HTTP body, shared by the Lab's HTTP side and the
// transports of other packages through the transport SPI: no HTTP client, no
// protocol, only the stream of a `fetch` response.

/**
 * Bytes appended into one buffer, grown by doubling: what is held is the bytes
 * and one array, however many chunks they came in.
 */
export class Accumulator {
  #buffer = new Uint8Array(0);
  #length = 0;
  get length() {
    return this.#length;
  }
  push(chunk: Uint8Array) {
    const needed = this.#length + chunk.length;
    if (needed > this.#buffer.length) {
      const grown = new Uint8Array(Math.max(needed, this.#buffer.length * 2, 1024));
      grown.set(this.#buffer.subarray(0, this.#length));
      this.#buffer = grown;
    }
    this.#buffer.set(chunk, this.#length);
    this.#length = needed;
  }
  take(): Uint8Array<ArrayBuffer> {
    return this.#buffer.slice(0, this.#length);
  }
}

/** Cancels a body that will not be read, so that its connection is released. Never throws. */
export function discardBody(stream: ReadableStream<Uint8Array> | null | undefined): void {
  try {
    void stream?.cancel().catch(() => {});
  } catch {
    // A locked or foreign stream: nothing more can be done from here.
  }
}

/** What reading a body came to. */
export type BodyRead =
  | Uint8Array<ArrayBuffer>
  /** Past `maxBytes`: the stream was cancelled. */
  | "too-large"
  /** `signal` aborted: the stream was cancelled. */
  | "ended"
  /** The stream failed, or gave a chunk that is no `Uint8Array`. */
  | { readonly cause: unknown };

/**
 * Reads `stream` whole into one buffer, of at most `maxBytes`. On every exit
 * but the end of the stream, the stream is cancelled; on every exit, the
 * reader's lock is released. An abort of `signal` cancels the reader, which
 * settles the read in flight: no reaction is added per chunk. A null stream is
 * an empty body.
 */
export async function readBoundedBody(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  signal: AbortSignal,
): Promise<BodyRead> {
  if (stream === null) return new Uint8Array();
  if (signal.aborted) {
    discardBody(stream);
    return "ended";
  }
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = stream.getReader();
  } catch (cause) {
    return { cause };
  }
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  const whole = new Accumulator();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (signal.aborted) return "ended";
      if (chunk.done) return whole.take();
      const value: unknown = chunk.value;
      if (!(value instanceof Uint8Array)) {
        cancel();
        return { cause: new TypeError("a chunk is no Uint8Array") };
      }
      if (whole.length + value.length > maxBytes) {
        cancel();
        return "too-large";
      }
      whole.push(value);
    }
  } catch (cause) {
    // A timeout or an abort is told by the caller, from its own flags.
    cancel();
    return { cause };
  } finally {
    signal.removeEventListener("abort", cancel);
    try {
      reader.releaseLock();
    } catch {
      // Released already, or the runtime refuses while a read is pending.
    }
  }
}
