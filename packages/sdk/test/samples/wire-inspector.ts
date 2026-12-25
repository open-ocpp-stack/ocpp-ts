import { createWireInspector } from "../../src/wire/index.js";
import type { WireObservation } from "../../src/wire/index.js";

type Socket = {
  onText(listener: (text: string) => void): void;
  send(text: string): void;
};

export function relay(station: Socket, csms: Socket, log: (value: unknown) => void) {
  const inspector = createWireInspector({
    onObservation: (observation: WireObservation) => log(observation),
    onError: (error) => log(error),
  });

  station.onText((text) => {
    csms.send(text);
    inspector.observe(text, {
      direction: "station-to-csms",
      version: "2.0.1",
      encoding: "text",
      connection: { chargePointId: "CP-1" },
    });
  });
}
