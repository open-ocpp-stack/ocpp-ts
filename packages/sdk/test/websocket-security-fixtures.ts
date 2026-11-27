// Helpers shared by the security profile tests of the WebSocket transport
// (#26): bytes from hexadecimal, a polling wait, and an HTTPS server on the
// loopback.
import { createServer } from "node:https";
import type { Server, ServerOptions } from "node:https";
import type { AddressInfo } from "node:net";

import { later } from "./websocket-loopback.js";

/** The bytes `hex` spells, two digits per byte. */
export const fromHex = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

/** Waits until `check` holds, polling every 5 ms, and throws after `tries` polls. */
export const until = async (check: () => boolean, tries = 200): Promise<void> => {
  for (let tried = 0; !check(); tried += 1) {
    if (tried > tries) throw new Error("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/** An HTTPS server listening on the loopback with `options`, closed in the next `closeAll`. */
export async function httpsLoopback(options: ServerOptions) {
  const https: Server = createServer(options);
  await new Promise<void>((resolve) => https.listen(0, "127.0.0.1", resolve));
  later(
    () =>
      new Promise<void>((resolve) => {
        https.closeAllConnections();
        https.close(() => resolve());
      }),
  );
  const { port } = https.address() as AddressInfo;
  return { https, url: `wss://127.0.0.1:${port}` };
}
