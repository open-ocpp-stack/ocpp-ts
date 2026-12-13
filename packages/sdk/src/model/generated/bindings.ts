// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// inventorySha256: 02d3d9b3ad6101d11e0ab6a106599708fc18da20273db56fcf1fa043644d82b4
// directionRulesSha256: c75351fccf2d66dfc13c39fbf78e54726f61983321876b967cfcbf227d3ea73a

// One key per version that has a SOAP binding, with the actions it has on JSON only.
export const jsonOnlyActions = {
  "1.2": [],
  "1.5": [],
  "1.6": [
    "CertificateSigned",
    "DeleteCertificate",
    "ExtendedTriggerMessage",
    "GetInstalledCertificateIds",
    "GetLog",
    "InstallCertificate",
    "LogStatusNotification",
    "SecurityEventNotification",
    "SignCertificate",
    "SignedFirmwareStatusNotification",
    "SignedUpdateFirmware",
  ],
} as const;
