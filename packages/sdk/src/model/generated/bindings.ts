// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// inventorySha256: 8fccfa422eac5c3fb78df16bbd111bc434895342b656833ada9db5155c655e40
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
