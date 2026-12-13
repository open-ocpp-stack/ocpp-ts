// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// inventorySha256: 45202503618caca0123442b772e6faa647675120c11ea4be0d21019fcc29f3cf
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
