// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 1.6
// inventorySha256: 02d3d9b3ad6101d11e0ab6a106599708fc18da20273db56fcf1fa043644d82b4
// featureProfilesSha256: 9da6c8d811608b86fe16ed36a50c03d4c57b431442d60ea6d307530f804113ad

// The actions per feature profile, in the order of section 9.1.29.
export const featureProfiles = {
  Core: [
    "Authorize",
    "BootNotification",
    "ChangeAvailability",
    "ChangeConfiguration",
    "ClearCache",
    "DataTransfer",
    "GetConfiguration",
    "Heartbeat",
    "MeterValues",
    "RemoteStartTransaction",
    "RemoteStopTransaction",
    "Reset",
    "StartTransaction",
    "StatusNotification",
    "StopTransaction",
    "UnlockConnector",
  ],
  FirmwareManagement: [
    "DiagnosticsStatusNotification",
    "FirmwareStatusNotification",
    "GetDiagnostics",
    "UpdateFirmware",
  ],
  LocalAuthListManagement: ["GetLocalListVersion", "SendLocalList"],
  Reservation: ["CancelReservation", "ReserveNow"],
  SmartCharging: ["ClearChargingProfile", "GetCompositeSchedule", "SetChargingProfile"],
  RemoteTrigger: ["TriggerMessage"],
} as const;
