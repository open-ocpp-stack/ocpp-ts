import { createCsms, defineOffer, events } from "../../src/index.js";
import { schemas } from "../../src/validation/v16.js";

export const csms = createCsms({
  offers: [defineOffer({ version: "1.6", binding: "json", schemas })],
});

/** Tells each session that ends, until the stream has dropped an event. */
export async function watch(): Promise<number> {
  const stream = events(csms, { buffer: 1024, types: ["session-opened", "session-ended"] });
  for await (const event of stream) {
    // `event.type` is "session-opened" or "session-ended".
    if (event.type === "session-ended") console.warn(event.identity, event.initiator);
    // `break` ends the stream: it stops listening.
    if (stream.dropped > 0) break;
  }
  return stream.dropped;
}
