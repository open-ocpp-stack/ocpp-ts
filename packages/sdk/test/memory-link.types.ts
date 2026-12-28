import { acceptMemory, connectMemory, createMemoryLink } from "../src/transports/memory.js";
import type { MemoryDelivery, MemoryFrame, MemoryLink } from "../src/transports/memory.js";
import { createCsms, createStation, defineOffer, onCall } from "../src/index.js";
import type { Session } from "../src/index.js";
import type { Role } from "../src/model/index.js";
import type { Transport } from "../src/rpc/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";

const offer16 = defineOffer({ binding: "json", version: "1.6", schemas: schemas16 });
const station16 = createStation({ offers: [offer16] });
const csms16 = createCsms({ offers: [offer16] });
connectMemory(station16, csms16, { identity: "CP1", identityCase: "sensitive" });
connectMemory(station16, csms16, { identityCase: "insensitive" });
// @ts-expect-error The case of an identity is kept or folded, never raised.
connectMemory(station16, csms16, { identityCase: "upper" });
// @ts-expect-error The case of an identity is named, not a flag.
connectMemory(station16, csms16, { identityCase: true });

// The session of a CSMS alone has the version that the caller names.
const offer201 = defineOffer({ binding: "json", version: "2.0.1", schemas: schemas201 });
const csmsBoth = createCsms({ offers: [offer201, offer16] });
const alone = acceptMemory(csmsBoth, createMemoryLink(), { version: "1.6", identity: "CP1" });
if (alone.ok) {
  const session: Session<"1.6", "json", "csms"> = alone.value;
  onCall(session, "Authorize", ({ idTag }) => ({
    idTagInfo: { status: idTag === "" ? "Invalid" : "Accepted" },
  }));
  // @ts-expect-error A CSMS does not receive the CALLs that it sends.
  onCall(alone.value, "Reset", () => ({ status: "Accepted" }));
}
declare const either: "1.6" | "2.0.1";
const union = acceptMemory(csmsBoth, createMemoryLink(), { version: either, identity: "CP1" });
if (union.ok) {
  const version: "1.6" | "2.0.1" = union.value.version;
  void version;
  // @ts-expect-error Its version is not known: narrow it first.
  const narrowed: Session<"1.6", "json", "csms"> = union.value;
  void narrowed;
}
// @ts-expect-error The CSMS does not offer the version.
acceptMemory(csms16, createMemoryLink(), { version: "2.0.1", identity: "CP1" });
// @ts-expect-error Nothing negotiates the version: it is named.
acceptMemory(csms16, createMemoryLink(), { identity: "CP1" });
// @ts-expect-error Nor does the link tell the identity of the station.
acceptMemory(csms16, createMemoryLink(), { version: "1.6" });
// @ts-expect-error The endpoint is a CSMS.
acceptMemory(station16, createMemoryLink(), { version: "1.6", identity: "CP1" });
// @ts-expect-error The link is given: its other end is the caller's.
acceptMemory(csms16, undefined, { version: "1.6", identity: "CP1" });

const { scheduler } = createVirtualTime();
const link: MemoryLink = createMemoryLink();
createMemoryLink({});
createMemoryLink({ scheduler });
createMemoryLink({ intercept: () => ({ kind: "drop" }) });
const scripted: MemoryLink = createMemoryLink({
  scheduler,
  intercept: ({ from, raw, index }) =>
    from === "station" && raw !== "" && index > 0
      ? { kind: "duplicate", copies: 2, ms: 10 }
      : { kind: "delay", ms: 10 },
});

const station: Transport = link.station;
const csms: Transport = link.csms;
const connected: boolean = link.connected;
link.disconnect();
link.disconnect(new Error("gone"));
link.disconnect("gone");

const deliveries: readonly MemoryDelivery[] = [
  { kind: "deliver" },
  { kind: "drop" },
  { kind: "delay", ms: 1 },
  { kind: "duplicate" },
  { kind: "duplicate", copies: 2 },
  { kind: "duplicate", ms: 1 },
  { kind: "reject", delivered: true },
  { kind: "reject", delivered: false, cause: new Error("reset") },
  { kind: "reject", delivered: false, cause: "reset" },
];
const describeFrame = (frame: MemoryFrame): readonly [Role, string, number] => [
  frame.from,
  frame.raw,
  frame.index,
];

// @ts-expect-error a delay has a duration
const noDuration: MemoryDelivery = { kind: "delay" };
// @ts-expect-error a dropped frame has no delay
const delayedDrop: MemoryDelivery = { kind: "drop", ms: 1 };
// @ts-expect-error an unknown fault
const unknownFault: MemoryDelivery = { kind: "corrupt" };
// @ts-expect-error a rejection says whether the frame arrived
const undecided: MemoryDelivery = { kind: "reject" };
// @ts-expect-error a rejection says it with a boolean
const vague: MemoryDelivery = { kind: "reject", delivered: "maybe" };
// @ts-expect-error a rejection has no delay
const delayedRejection: MemoryDelivery = { kind: "reject", delivered: true, ms: 1 };
// @ts-expect-error intercept decides for each frame
createMemoryLink({ intercept: () => {} });
// @ts-expect-error intercept decides synchronously
createMemoryLink({ intercept: async () => ({ kind: "deliver" }) });
// @ts-expect-error a frame carries text
createMemoryLink({ intercept: ({ raw }) => ({ kind: "delay", ms: raw }) });
// @ts-expect-error a scheduler, not a clock
createMemoryLink({ scheduler: createVirtualTime().clock });
// @ts-expect-error a link is disconnected with disconnect
link.connected = false;
// @ts-expect-error the ends of a link are fixed
link.station = link.csms;
// @ts-expect-error a link is no transport: its ends are
const notATransport: Transport = link;
const readFrame = (frame: MemoryFrame): void => {
  // @ts-expect-error a frame is read only
  frame.raw = "";
};

export const positive = [scripted, station, csms, connected, deliveries, describeFrame];
export const negative = [
  noDuration,
  delayedDrop,
  unknownFault,
  undecided,
  vague,
  delayedRejection,
  notATransport,
  readFrame,
];
