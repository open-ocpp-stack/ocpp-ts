// RFC 6455 frames written byte by byte, valid or not (#285). The nominal
// transports never write a frame themselves: their runtime does. This module
// is the only place where a frame is built by hand, so that a test can send
// what no runtime would. It imports `node:buffer` alone: nothing of the SDK.
import { Buffer } from "node:buffer";

/** One frame, every bit of its header chosen (RFC 6455 §5.2). */
export interface FrameSpec {
  /** FIN: true by default. */
  readonly fin?: boolean;
  /** RSV1, RSV2, RSV3, as a 3-bit number: 0 by default. */
  readonly rsv?: number;
  /** A 4-bit opcode, defined or not. */
  readonly opcode: number;
  /** The masking key, which sets the MASK bit; none when absent. */
  readonly mask?: readonly [number, number, number, number];
  readonly payload?: Uint8Array | string;
  /**
   * How the payload length is written: the shortest form by default, or the
   * 16-bit or 64-bit extended form even when a shorter one fits (§5.2 asks for
   * the minimal one).
   */
  readonly length?: "minimal" | "16" | "64";
  /** A length written in place of the real one, for a 64-bit length with its top bit set. */
  readonly declaredLength?: bigint;
}

/** The opcodes RFC 6455 §5.2 defines. */
export const OPCODE = {
  continuation: 0x0,
  text: 0x1,
  binary: 0x2,
  close: 0x8,
  ping: 0x9,
  pong: 0xa,
} as const;

/** The masking key a client of these tests uses: any key works, a fixed one keeps bytes stable. */
export const KEY = [0x37, 0xfa, 0x21, 0x3d] as const;

const bytesOf = (payload: Uint8Array | string | undefined): Buffer =>
  typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload ?? []);

/** The bytes of `spec`, exactly as given: nothing is checked. */
export function encodeFrame(spec: FrameSpec): Buffer {
  const payload = bytesOf(spec.payload);
  const first =
    ((spec.fin ?? true) ? 0x80 : 0) | (((spec.rsv ?? 0) & 0b111) << 4) | (spec.opcode & 0xf);
  const masked = spec.mask !== undefined ? 0x80 : 0;
  const form =
    spec.length === undefined || spec.length === "minimal"
      ? payload.length < 126
        ? "7"
        : payload.length < 0x10000
          ? "16"
          : "64"
      : spec.length;
  let header: Buffer;
  if (form === "7") header = Buffer.from([first, masked | payload.length]);
  else if (form === "16") {
    header = Buffer.alloc(4);
    header[0] = first;
    header[1] = masked | 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = first;
    header[1] = masked | 127;
    header.writeBigUInt64BE(spec.declaredLength ?? BigInt(payload.length), 2);
  }
  if (spec.mask === undefined) return Buffer.concat([header, payload]);
  const key = Buffer.from(spec.mask);
  const body = Buffer.from(payload.map((byte, index) => byte ^ key[index % 4]!));
  return Buffer.concat([header, key, body]);
}

/** The payload of a close frame: a 2-byte code, then a reason (§5.5.1). */
export function closePayload(code: number, reason: Uint8Array | string = ""): Buffer {
  const head = Buffer.alloc(2);
  head.writeUInt16BE(code);
  return Buffer.concat([head, bytesOf(reason)]);
}

/** A frame read back from the bytes a runtime wrote: enough to tell a close and its code. */
export interface ReadFrame {
  readonly fin: boolean;
  readonly rsv: number;
  readonly opcode: number;
  readonly masked: boolean;
  readonly payload: Buffer;
}

/**
 * The frames in `bytes`, in order, and what is left of an incomplete one.
 * Unmasks a masked payload. Refuses nothing: it only reads.
 */
export function readFrames(bytes: Buffer): { frames: ReadFrame[]; rest: Buffer } {
  const frames: ReadFrame[] = [];
  let at = 0;
  for (;;) {
    if (bytes.length - at < 2) break;
    const first = bytes[at]!;
    const second = bytes[at + 1]!;
    let length = second & 0x7f;
    let offset = at + 2;
    if (length === 126) {
      if (bytes.length - offset < 2) break;
      length = bytes.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      if (bytes.length - offset < 8) break;
      length = Number(bytes.readBigUInt64BE(offset));
      offset += 8;
    }
    const masked = (second & 0x80) !== 0;
    const key = masked ? bytes.subarray(offset, offset + 4) : undefined;
    if (masked) offset += 4;
    if (bytes.length - offset < length) break;
    const raw = bytes.subarray(offset, offset + length);
    const payload =
      key === undefined ? Buffer.from(raw) : Buffer.from(raw.map((b, i) => b ^ key[i % 4]!));
    frames.push({
      fin: (first & 0x80) !== 0,
      rsv: (first >> 4) & 0b111,
      opcode: first & 0xf,
      masked,
      payload,
    });
    at = offset + length;
  }
  return { frames, rest: bytes.subarray(at) };
}

/** The code of a close frame's payload, 1005 when it has none (§7.1.5). */
export const closeCodeOf = (frame: ReadFrame): number =>
  frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : 1005;
