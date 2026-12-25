// The registries of an offer: vendor actions with their payloads, DataTransfer
// and CustomData.
import { call, createStation, defineOffer, onCall } from "@open-ocpp-stack/ocpp-ts/rpc";
import type { SessionOf } from "@open-ocpp-stack/ocpp-ts/rpc";
import {
  defineAction,
  defineCustomData,
  defineDataTransfer,
} from "@open-ocpp-stack/ocpp-ts/validation";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v201";

const schema = { $schema: "http://json-schema.org/draft-06/schema#", type: "object" } as const;
const both = {
  request: schema,
  response: schema,
  routes: [
    { sender: "station", receiver: "csms" },
    { sender: "csms", receiver: "station" },
  ],
} as const;
const ping = defineAction<"VendorPing", { at: string }, { status: "Alive" | "Busy" }>({
  ...both,
  action: "VendorPing",
});
const door = defineAction<"VendorDoor", { open: boolean }, { angle: number }>({
  ...both,
  action: "VendorDoor",
});
const light = defineAction<"VendorLight", { color: string }, { on: boolean }>({
  ...both,
  action: "VendorLight",
});
const offer = defineOffer({
  version: "2.0.1",
  binding: "json",
  schemas,
  extensions: {
    actions: [ping, door, light],
    dataTransfer: [defineDataTransfer({ vendorId: "com.example", request: schema })],
    customData: [defineCustomData({ vendorId: "com.example", schema })],
  },
});
export const station = createStation({ offers: [offer] });

export async function use(session: SessionOf<typeof station>) {
  onCall(session, "VendorDoor", ({ open }) => ({ angle: open ? 90 : 0 }));
  onCall(session, "VendorLight", ({ color }) => ({ on: color !== "" }));
  onCall(session, "Reset", () => ({ status: "Accepted" }));
  const pinged = await call(session, "VendorPing", { at: "2026-01-01T00:00:00Z" });
  const beat = await call(session, "Heartbeat", {});
  return pinged.ok && beat.ok ? [pinged.value.status, beat.value.currentTime] : undefined;
}
