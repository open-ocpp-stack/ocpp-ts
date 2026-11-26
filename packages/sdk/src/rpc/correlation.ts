// Temporary: the bounded outgoing side of #20 replaces it, with the same shapes.
import type { Result } from "../model/index.js";

interface TransportFailure {
  readonly kind: "transport";
  readonly cause: unknown;
}

interface CorrelatedText {
  readonly raw: string;
  /** Called once the text is handed over. Must not throw. */
  readonly written?: () => void;
}

interface CorrelatedCall<Context> extends CorrelatedText {
  readonly messageId: string;
  /** What reading the reply takes. */
  readonly context: Context;
}

/** A text that waits for no reply: a SEND, or a reply to the peer. */
interface PostedText extends CorrelatedText {
  /** The id of a SEND. */
  readonly messageId?: string;
}

interface CorrelatedOperation<Value, Failure = never> {
  /** Never rejects. */
  readonly outcome: Promise<Result<Value, Failure | TransportFailure>>;
}

/** The CALLs of one connection that wait for their reply. */
export interface Correlation<Context, Value, Failure> {
  /** Writes a CALL at once. Its id must not be that of a CALL in flight. */
  submit(
    call: CorrelatedCall<Context>,
  ): CorrelatedOperation<Value, Failure> & { readonly messageId: string };
  /** Writes a reply or a SEND at once. */
  post(message: PostedText): CorrelatedOperation<void>;
  /**
   * Takes a reply. `read` runs only for a CALL in flight, which its result
   * settles; what it throws is thrown, and the CALL stays in flight.
   */
  receive(
    messageId: string,
    read: (context: Context) => Result<Value, Failure>,
  ): { readonly kind: "settled" } | { readonly kind: "unmatched" };
}

/** `write` hands a text over, as `Transport.write` does. */
export function createCorrelation<Context, Value, Failure>({
  write,
}: {
  readonly write: (raw: string) => Promise<void>;
}): Correlation<Context, Value, Failure> {
  interface Call {
    readonly context: Context;
    readonly settle: (result: Result<Value, Failure | TransportFailure>) => void;
  }
  const inFlight = new Map<string, Call>();

  async function handOver({
    raw,
    written,
  }: CorrelatedText): Promise<Result<void, TransportFailure>> {
    try {
      await write(raw);
      written?.();
      return { ok: true, value: undefined };
    } catch (cause) {
      return { ok: false, error: { kind: "transport", cause } };
    }
  }

  return {
    submit(message) {
      const { messageId, context } = message;
      const outcome = new Promise<Result<Value, Failure | TransportFailure>>((settle) => {
        const call: Call = { context, settle };
        // Before the write, which may give the reply.
        inFlight.set(messageId, call);
        void handOver(message).then((result) => {
          if (result.ok) return;
          // Another CALL may have taken the id. Without effect if the reply came first.
          if (inFlight.get(messageId) === call) inFlight.delete(messageId);
          settle(result);
        });
      });
      return { messageId, outcome };
    },
    post: (message) => ({ outcome: handOver(message) }),
    receive(messageId, read) {
      const call = inFlight.get(messageId);
      if (!call) return { kind: "unmatched" };
      const result = read(call.context);
      inFlight.delete(messageId);
      call.settle(result);
      return { kind: "settled" };
    },
  };
}
