// The RFC 6455 framing faults of #285, each with the verdict RFC 6455 gives
// its receiver, and the valid framings next to them that a receiver must
// deliver. A fault is written by the peer of the side under test: `toServer`
// frames are a client's, masked (§5.1), `toClient` frames a server's, not
// masked. Every case ends in one TEXT message whose OCPP content is a valid
// CALL, so that a refusal can only be the framing's; that CALL holds a
// character of two bytes or more, which one valid framing splits. It imports `node:*` and
// this directory alone: nothing of the SDK.
import { Buffer } from "node:buffer";

import { KEY, OPCODE, closePayload, encodeFrame } from "./frames.js";
import type { FrameSpec } from "./frames.js";

/** Who writes the frames: the peer of the side under test. */
export type Direction = "toServer" | "toClient";

/** What RFC 6455 has a receiver do with a case. */
type Verdict =
  /**
   * _Fail the WebSocket Connection_ (§7.1.7), with the status code the
   * receiver sends: 1002 for a protocol error, 1007 for data that is not
   * UTF-8 (§7.4.1, §8.1), 1009 for a length the receiver cannot take.
   */
  | { readonly kind: "fail"; readonly code: 1002 | 1007 | 1009 }
  /** Delivered: the CALL is one message, handled as any other. */
  | { readonly kind: "deliver" };

export interface FramingCase {
  readonly name: string;
  /** The section of RFC 6455 that gives the verdict. */
  readonly section: string;
  readonly verdict: Verdict;
  /** The bytes the peer writes, for `text`, the CALL the case carries. */
  readonly bytes: (direction: Direction, text: string) => Buffer;
}

/** A frame of `direction`: masked toward a server, not toward a client. */
const frame = (direction: Direction, spec: FrameSpec): Buffer =>
  encodeFrame({ ...spec, ...(direction === "toServer" ? { mask: KEY } : {}) });

/** `spec`, then `text` as one valid TEXT frame. */
const thenText =
  (...specs: readonly FrameSpec[]) =>
  (direction: Direction, text: string): Buffer =>
    Buffer.concat([
      ...specs.map((spec) => frame(direction, spec)),
      frame(direction, { opcode: OPCODE.text, payload: text }),
    ]);

const halves = (text: string): [string, string] => [
  text.slice(0, text.length >> 1),
  text.slice(text.length >> 1),
];

export const framingFaults: readonly FramingCase[] = [
  {
    name: "a reserved data opcode (0x3)",
    section: "§5.2",
    verdict: { kind: "fail", code: 1002 },
    bytes: thenText({ opcode: 0x3, payload: "x" }),
  },
  {
    name: "a reserved control opcode (0xB)",
    section: "§5.2",
    verdict: { kind: "fail", code: 1002 },
    bytes: thenText({ opcode: 0xb }),
  },
  {
    name: "RSV1 set with no extension negotiated",
    section: "§5.2",
    verdict: { kind: "fail", code: 1002 },
    bytes: (direction, text) =>
      frame(direction, { opcode: OPCODE.text, rsv: 0b100, payload: text }),
  },
  {
    name: "RSV2 and RSV3 set",
    section: "§5.2",
    verdict: { kind: "fail", code: 1002 },
    bytes: (direction, text) =>
      frame(direction, { opcode: OPCODE.text, rsv: 0b011, payload: text }),
  },
  {
    name: "a masking that is the other side's (a client's frame unmasked, a server's masked)",
    section: "§5.1",
    verdict: { kind: "fail", code: 1002 },
    bytes: (direction, text) =>
      encodeFrame({
        opcode: OPCODE.text,
        payload: text,
        ...(direction === "toServer" ? {} : { mask: KEY }),
      }),
  },
  {
    name: "a fragmented control frame (a ping without FIN)",
    section: "§5.5",
    verdict: { kind: "fail", code: 1002 },
    bytes: thenText({ opcode: OPCODE.ping, fin: false }),
  },
  {
    name: "a control frame of 126 bytes",
    section: "§5.5",
    verdict: { kind: "fail", code: 1002 },
    bytes: thenText({ opcode: OPCODE.ping, payload: Buffer.alloc(126, 0x61) }),
  },
  {
    name: "a continuation frame with no message to continue",
    section: "§5.4",
    verdict: { kind: "fail", code: 1002 },
    bytes: thenText({ opcode: OPCODE.continuation, payload: "x" }),
  },
  {
    name: "a TEXT frame inside a fragmented message",
    section: "§5.4",
    verdict: { kind: "fail", code: 1002 },
    bytes: (direction, text) =>
      Buffer.concat([
        frame(direction, { opcode: OPCODE.text, fin: false, payload: halves(text)[0] }),
        frame(direction, { opcode: OPCODE.text, payload: text }),
      ]),
  },
  {
    name: "a TEXT frame that is not UTF-8",
    section: "§8.1",
    verdict: { kind: "fail", code: 1007 },
    bytes: thenText({ opcode: OPCODE.text, payload: Buffer.from([0x5b, 0xc3, 0x28, 0x5d]) }),
  },
  {
    name: "a fragmented TEXT message whose second fragment is not UTF-8",
    section: "§8.1",
    verdict: { kind: "fail", code: 1007 },
    bytes: thenText(
      { opcode: OPCODE.text, fin: false, payload: "[" },
      { opcode: OPCODE.continuation, payload: Buffer.from([0xed, 0xa0, 0x80, 0x5d]) },
    ),
  },
  {
    name: "a close frame of one byte",
    section: "§5.5.1",
    verdict: { kind: "fail", code: 1002 },
    bytes: (direction) => frame(direction, { opcode: OPCODE.close, payload: Buffer.from([0x03]) }),
  },
  {
    name: "a close frame with code 1005, which no endpoint may send",
    section: "§7.4.1",
    verdict: { kind: "fail", code: 1002 },
    bytes: (direction) => frame(direction, { opcode: OPCODE.close, payload: closePayload(1005) }),
  },
  {
    name: "a close frame with code 2999, which no range defines",
    section: "§7.4.2",
    verdict: { kind: "fail", code: 1002 },
    bytes: (direction) => frame(direction, { opcode: OPCODE.close, payload: closePayload(2999) }),
  },
  {
    name: "a close frame whose reason is not UTF-8",
    section: "§5.5.1",
    verdict: { kind: "fail", code: 1007 },
    bytes: (direction) =>
      frame(direction, {
        opcode: OPCODE.close,
        payload: closePayload(1000, Buffer.from([0xff])),
      }),
  },
  {
    name: "a 64-bit length with its most significant bit set",
    section: "§5.2",
    verdict: { kind: "fail", code: 1009 },
    bytes: (direction) =>
      frame(direction, { opcode: OPCODE.text, length: "64", declaredLength: 1n << 63n }),
  },
];

/** Valid framings of the CALL, which a receiver must deliver as one message. */
export const validFramings: readonly FramingCase[] = [
  {
    name: "a TEXT message in two fragments",
    section: "§5.4",
    verdict: { kind: "deliver" },
    bytes: (direction, text) =>
      Buffer.concat([
        frame(direction, { opcode: OPCODE.text, fin: false, payload: halves(text)[0] }),
        frame(direction, { opcode: OPCODE.continuation, payload: halves(text)[1] }),
      ]),
  },
  {
    name: "a ping between two fragments",
    section: "§5.4",
    verdict: { kind: "deliver" },
    bytes: (direction, text) =>
      Buffer.concat([
        frame(direction, { opcode: OPCODE.text, fin: false, payload: halves(text)[0] }),
        frame(direction, { opcode: OPCODE.ping, payload: "p" }),
        frame(direction, { opcode: OPCODE.continuation, payload: halves(text)[1] }),
      ]),
  },
  {
    name: "a fragmented message ended by an empty continuation",
    section: "§5.4",
    verdict: { kind: "deliver" },
    bytes: (direction, text) =>
      Buffer.concat([
        frame(direction, { opcode: OPCODE.text, fin: false, payload: text }),
        frame(direction, { opcode: OPCODE.continuation }),
      ]),
  },
  {
    name: "a UTF-8 character split between two fragments",
    section: "§8.1",
    verdict: { kind: "deliver" },
    bytes: (direction, text) => {
      // Split inside the first character of two bytes or more, which the CALL must have.
      const bytes = Buffer.from(text, "utf8");
      const at = bytes.findIndex((byte) => byte >= 0xc0) + 1;
      if (at === 0) throw new RangeError("The CALL has no character of two bytes or more");
      return Buffer.concat([
        frame(direction, { opcode: OPCODE.text, fin: false, payload: bytes.subarray(0, at) }),
        frame(direction, { opcode: OPCODE.continuation, payload: bytes.subarray(at) }),
      ]);
    },
  },
];
