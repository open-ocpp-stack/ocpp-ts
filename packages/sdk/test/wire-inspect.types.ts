import { createWireInspector } from "../src/index.js";
import type {
  FrameFor,
  Version,
  WireCapture,
  WireContext,
  WireDirection,
  WireEncoding,
  WireInspector,
  WireInspectorOptions,
  WireObservation,
  WireObservationMetadata,
} from "../src/index.js";

declare const raw: string;

const directions: WireDirection[] = ["station-to-csms", "csms-to-station"];
const encodings: WireEncoding[] = ["text", "binary", "lossy-binary"];
const captures: WireCapture[] = ["metadata", "raw", "decoded"];

const options: WireInspectorOptions = {
  capture: "raw",
  maxRawLength: 1024,
  onObservation: async (observation: WireObservation) => {
    const metadata: WireObservationMetadata = observation.metadata;
    void metadata;
  },
  onError: (error: unknown) => void error,
  now: () => new Date(),
};
const inspector: WireInspector = createWireInspector(options);
const defaults: WireInspector = createWireInspector();
const syncObserver = createWireInspector({ onObservation: () => undefined });

const minimal: WireContext = { direction: "station-to-csms", version: "1.6" };
const legacy12: WireContext = { direction: "csms-to-station", version: "1.2" };
const legacy15: WireContext = { direction: "station-to-csms", version: "1.5" };
const full: WireContext = {
  direction: "csms-to-station",
  version: "2.1",
  encoding: "lossy-binary",
  connection: { chargePointId: "CP-1", sessionId: 42 },
};
inspector.observe(raw, minimal);
inspector.observe(raw, legacy12);
inspector.observe(raw, legacy15);
inspector.observe(raw, full);
const nothing: void = defaults.observe(raw, { direction: "station-to-csms", version: "2.0.1" });

// @ts-expect-error unknown capture mode
createWireInspector({ capture: "payload" });
// @ts-expect-error unknown direction
inspector.observe(raw, { direction: "cp-to-csms", version: "1.6" });
// @ts-expect-error unknown version
inspector.observe(raw, { direction: "station-to-csms", version: "2.2" });
// @ts-expect-error direction is required
inspector.observe(raw, { version: "1.6" });
// @ts-expect-error unknown encoding
inspector.observe(raw, { direction: "station-to-csms", version: "1.6", encoding: "utf16" });
// @ts-expect-error observe returns void, not a value
const notAString: string = inspector.observe(raw, minimal);
// @ts-expect-error observe returns void, not a promise
const notAPromise: Promise<void> = inspector.observe(raw, minimal);

declare const observation: WireObservation;
// @ts-expect-error raw is readonly: observers cannot rewrite the text
observation.raw = "";
// @ts-expect-error metadata fields are readonly
observation.metadata.messageId = "a1";
// @ts-expect-error metadata carries no payload
const payload: unknown = observation.metadata.payload;

const { decoded } = observation;
if (decoded !== undefined) {
  if (decoded.ok) {
    const frame: FrameFor<Version> = decoded.frame;
    void frame;
    // @ts-expect-error only a refusal has the unchecked value
    void decoded.value;
  } else {
    const value: unknown = decoded.value;
    void value;
    // @ts-expect-error a refused frame is not a frame
    void decoded.frame;
  }
}
// @ts-expect-error decoded is absent from the other captures
void observation.decoded.ok;

void [captures, directions, encodings, notAPromise, notAString, nothing, payload, syncObserver];
