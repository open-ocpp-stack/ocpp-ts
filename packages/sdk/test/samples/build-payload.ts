import { isNonEmpty } from "../../src/model/index.js";
import type { Draft, RequestOf } from "../../src/model/index.js";

type TransactionEvent = RequestOf<"2.0.1", "TransactionEvent">;

export function transactionUpdate(powers: readonly number[], charging: boolean): TransactionEvent {
  const timestamp = "2026-01-01T00:00:00Z";
  const event: Draft<TransactionEvent> = {
    eventType: "Updated",
    timestamp,
    triggerReason: "MeterValuePeriodic",
    seqNo: 1,
    transactionInfo: { transactionId: "tx-1" },
  };
  if (charging) event.transactionInfo.chargingState = "Charging";

  // `map` gives a list that may be empty; `sampledValue` needs an item.
  const sampledValue = powers.map((value) => ({ value }));
  if (isNonEmpty(sampledValue)) {
    event.meterValue = [{ timestamp, sampledValue }];
    event.meterValue.push({ timestamp, sampledValue: [{ value: 0 }] });
  }
  return event;
}

// 2 meter values
console.log(transactionUpdate([7200, 7400], true).meterValue?.length, "meter values");
