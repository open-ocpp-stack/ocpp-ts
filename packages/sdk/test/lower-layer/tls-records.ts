// A TCP relay that cuts the byte stream between a client and a TLS server
// into TLS records (RFC 8446 §5.1: a 5-byte header, type, version, length)
// and applies one fault to one record (#285). The bytes it does not touch
// pass as they came. It imports `node:*` alone: nothing of the SDK.
import { Buffer } from "node:buffer";
import { connect, createServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";

/** The record content types of RFC 8446 §5.1. */
export const RECORD = {
  changeCipherSpec: 20,
  alert: 21,
  handshake: 22,
  applicationData: 23,
} as const;

/** One record, as the relay sees it. */
export interface TlsRecord {
  /** `toServer` from the client, `toClient` from the server. */
  readonly direction: "toServer" | "toClient";
  /** From 0, per direction. */
  readonly index: number;
  readonly type: number;
  readonly bytes: Buffer;
}

/** What becomes of the record a fault selects. */
export type RecordFault =
  /** One bit of its last byte flipped: an encrypted record then fails its integrity check. */
  | { readonly kind: "flip" }
  /** Its first `bytes` sent, then the stream ends (FIN), in both directions. */
  | { readonly kind: "truncate"; readonly bytes: number }
  /** Both streams reset, the record not sent. */
  | { readonly kind: "reset" }
  /** Other bytes sent in its place. */
  | { readonly kind: "replace"; readonly bytes: Buffer };

/**
 * A relay to `target` on the loopback: `select` picks the one record that
 * `fault` applies to, the first it returns true for. `applied` tells whether
 * it did, so that a test of a fault that never applied cannot pass.
 */
export async function recordFaultRelay(
  target: { readonly port: number },
  select: (record: TlsRecord) => boolean,
  fault: RecordFault,
): Promise<{
  readonly port: number;
  readonly applied: () => TlsRecord | undefined;
  readonly close: () => Promise<void>;
}> {
  let applied: TlsRecord | undefined;
  const sockets = new Set<Socket>();
  const track = (socket: Socket): Socket => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    return socket;
  };
  const server = createServer((client) => {
    track(client);
    const upstream = track(connect(target.port, "127.0.0.1"));
    const pipe = (from: Socket, to: Socket, direction: TlsRecord["direction"]): void => {
      let pending: Buffer = Buffer.alloc(0);
      let index = 0;
      from.on("data", (chunk: Buffer) => {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= 5) {
          const length = 5 + pending.readUInt16BE(3);
          if (pending.length < length) break;
          const bytes = pending.subarray(0, length);
          pending = pending.subarray(length);
          const record = { direction, index: index++, type: bytes[0]!, bytes };
          if (applied !== undefined || !select(record)) {
            to.write(bytes);
            continue;
          }
          applied = record;
          if (fault.kind === "flip") {
            const copy = Buffer.from(bytes);
            copy[copy.length - 1]! ^= 0x01;
            to.write(copy);
          } else if (fault.kind === "replace") to.write(fault.bytes);
          else if (fault.kind === "truncate") {
            to.end(bytes.subarray(0, fault.bytes));
            from.end();
            return;
          } else {
            to.resetAndDestroy();
            from.resetAndDestroy();
            return;
          }
        }
      });
      from.on("end", () => to.end());
    };
    pipe(client, upstream, "toServer");
    pipe(upstream, client, "toClient");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    applied: () => applied,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
