// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// ocppVersion: 1.6
// inventorySha256: 45202503618caca0123442b772e6faa647675120c11ea4be0d21019fcc29f3cf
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
