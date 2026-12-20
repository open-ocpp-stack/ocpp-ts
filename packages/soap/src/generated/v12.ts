// This file is generated, do not edit.
// Regenerate with: node scripts/generate-soap-dialects.mjs --wsdl-dir <dir> --write
// formatVersion: 3
// csms: CentralSystemService.wsdl.wsdl sha256 dbfc3c95e11ebd347f721e2072d885a71201bde6f92d0cf17b507beeea464241
// station: ChargePointService.wsdl.wsdl sha256 62a9ca425f6fd18aff25e2ba5b721c8e77fbae5880d71bebf7d7de8dca27bf40

// OCPP 1.2 SOAP services: the CSMS's (CentralSystemService) and the
// station's (ChargePointService), as the pinned WSDLs define them.
export const services = {
  csms: {
    namespace: "urn://Ocpp/Cs/2010/08/",
    portType: "CentralSystemService",
    operations: {
      Authorize: {
        request: { element: "authorizeRequest", type: "AuthorizeRequest", action: "/Authorize" },
        response: {
          element: "authorizeResponse",
          type: "AuthorizeResponse",
          action: "urn://Ocpp/Cs/2010/08/:CentralSystemService:AuthorizeResponse",
          alternateActions: ["urn://Ocpp/Cs/2010/08/CentralSystemService/AuthorizeResponse"],
        },
      },
      StartTransaction: {
        request: {
          element: "startTransactionRequest",
          type: "StartTransactionRequest",
          action: "/StartTransaction",
        },
        response: {
          element: "startTransactionResponse",
          type: "StartTransactionResponse",
          action: "urn://Ocpp/Cs/2010/08/:CentralSystemService:StartTransactionResponse",
          alternateActions: ["urn://Ocpp/Cs/2010/08/CentralSystemService/StartTransactionResponse"],
        },
      },
      StopTransaction: {
        request: {
          element: "stopTransactionRequest",
          type: "StopTransactionRequest",
          action: "/StopTransaction",
        },
        response: {
          element: "stopTransactionResponse",
          type: "StopTransactionResponse",
          action: "urn://Ocpp/Cs/2010/08/:CentralSystemService:StopTransactionResponse",
          alternateActions: ["urn://Ocpp/Cs/2010/08/CentralSystemService/StopTransactionResponse"],
        },
      },
      Heartbeat: {
        request: { element: "heartbeatRequest", type: "HeartbeatRequest", action: "/Heartbeat" },
        response: {
          element: "heartbeatResponse",
          type: "HeartbeatResponse",
          action: "urn://Ocpp/Cs/2010/08/:CentralSystemService:HeartbeatResponse",
          alternateActions: ["urn://Ocpp/Cs/2010/08/CentralSystemService/HeartbeatResponse"],
        },
      },
      MeterValues: {
        request: {
          element: "meterValuesRequest",
          type: "MeterValuesRequest",
          action: "/MeterValues",
        },
        response: {
          element: "meterValuesResponse",
          type: "MeterValuesResponse",
          action: "urn://Ocpp/Cs/2010/08/:CentralSystemService:MeterValuesResponse",
          alternateActions: ["urn://Ocpp/Cs/2010/08/CentralSystemService/MeterValuesResponse"],
        },
      },
      BootNotification: {
        request: {
          element: "bootNotificationRequest",
          type: "BootNotificationRequest",
          action: "/BootNotification",
        },
        response: {
          element: "bootNotificationResponse",
          type: "BootNotificationResponse",
          action: "urn://Ocpp/Cs/2010/08/:CentralSystemService:BootNotificationResponse",
          alternateActions: ["urn://Ocpp/Cs/2010/08/CentralSystemService/BootNotificationResponse"],
        },
      },
      StatusNotification: {
        request: {
          element: "statusNotificationRequest",
          type: "StatusNotificationRequest",
          action: "/StatusNotification",
        },
        response: {
          element: "statusNotificationResponse",
          type: "StatusNotificationResponse",
          action: "urn://Ocpp/Cs/2010/08/:CentralSystemService:StatusNotificationResponse",
          alternateActions: [
            "urn://Ocpp/Cs/2010/08/CentralSystemService/StatusNotificationResponse",
          ],
        },
      },
      FirmwareStatusNotification: {
        request: {
          element: "firmwareStatusNotificationRequest",
          type: "FirmwareStatusNotificationRequest",
          action: "/FirmwareStatusNotification",
        },
        response: {
          element: "firmwareStatusNotificationResponse",
          type: "FirmwareStatusNotificationResponse",
          action: "urn://Ocpp/Cs/2010/08/:CentralSystemService:FirmwareStatusNotificationResponse",
          alternateActions: [
            "urn://Ocpp/Cs/2010/08/CentralSystemService/FirmwareStatusNotificationResponse",
          ],
        },
      },
      DiagnosticsStatusNotification: {
        request: {
          element: "diagnosticsStatusNotificationRequest",
          type: "DiagnosticsStatusNotificationRequest",
          action: "/DiagnosticsStatusNotification",
        },
        response: {
          element: "diagnosticsStatusNotificationResponse",
          type: "DiagnosticsStatusNotificationResponse",
          action:
            "urn://Ocpp/Cs/2010/08/:CentralSystemService:DiagnosticsStatusNotificationResponse",
          alternateActions: [
            "urn://Ocpp/Cs/2010/08/CentralSystemService/DiagnosticsStatusNotificationResponse",
          ],
        },
      },
    },
    types: {
      IdTagInfo: [
        {
          name: "status",
          type: "string",
          enumeration: ["Accepted", "Blocked", "Expired", "Invalid", "ConcurrentTx"],
        },
        { name: "expiryDate", type: "dateTime", optional: true },
        { name: "parentIdTag", type: "string", optional: true },
      ],
      AuthorizeRequest: [{ name: "idTag", type: "string" }],
      AuthorizeResponse: [{ name: "idTagInfo", type: "IdTagInfo" }],
      StartTransactionRequest: [
        { name: "connectorId", type: "integer" },
        { name: "idTag", type: "string" },
        { name: "timestamp", type: "dateTime" },
        { name: "meterStart", type: "integer" },
      ],
      StartTransactionResponse: [
        { name: "transactionId", type: "integer" },
        { name: "idTagInfo", type: "IdTagInfo" },
      ],
      StopTransactionRequest: [
        { name: "transactionId", type: "integer" },
        { name: "idTag", type: "string", optional: true },
        { name: "timestamp", type: "dateTime" },
        { name: "meterStop", type: "integer" },
      ],
      StopTransactionResponse: [{ name: "idTagInfo", type: "IdTagInfo", optional: true }],
      HeartbeatRequest: [],
      HeartbeatResponse: [{ name: "currentTime", type: "dateTime" }],
      MeterValue: [
        { name: "timestamp", type: "dateTime" },
        { name: "value", type: "integer" },
      ],
      MeterValuesRequest: [
        { name: "connectorId", type: "integer" },
        { name: "values", type: "MeterValue", optional: true, list: true },
      ],
      MeterValuesResponse: [],
      BootNotificationRequest: [
        { name: "chargePointVendor", type: "string" },
        { name: "chargePointModel", type: "string" },
        { name: "chargePointSerialNumber", type: "string", optional: true },
        { name: "chargeBoxSerialNumber", type: "string", optional: true },
        { name: "firmwareVersion", type: "string", optional: true },
        { name: "iccid", type: "string", optional: true },
        { name: "imsi", type: "string", optional: true },
        { name: "meterType", type: "string", optional: true },
        { name: "meterSerialNumber", type: "string", optional: true },
      ],
      BootNotificationResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected"] },
        { name: "currentTime", type: "dateTime", optional: true },
        { name: "heartbeatInterval", type: "integer", optional: true },
      ],
      StatusNotificationRequest: [
        { name: "connectorId", type: "integer" },
        {
          name: "status",
          type: "string",
          enumeration: ["Available", "Occupied", "Faulted", "Unavailable"],
        },
        {
          name: "errorCode",
          type: "string",
          enumeration: [
            "ConnectorLockFailure",
            "HighTemperature",
            "Mode3Error",
            "NoError",
            "PowerMeterFailure",
            "PowerSwitchFailure",
            "ReaderFailure",
            "ResetFailure",
          ],
        },
      ],
      StatusNotificationResponse: [],
      FirmwareStatusNotificationRequest: [
        {
          name: "status",
          type: "string",
          enumeration: ["Downloaded", "DownloadFailed", "InstallationFailed", "Installed"],
        },
      ],
      FirmwareStatusNotificationResponse: [],
      DiagnosticsStatusNotificationRequest: [
        { name: "status", type: "string", enumeration: ["Uploaded", "UploadFailed"] },
      ],
      DiagnosticsStatusNotificationResponse: [],
    },
  },
  station: {
    namespace: "urn://Ocpp/Cp/2010/08/",
    portType: "ChargePointService",
    operations: {
      UnlockConnector: {
        request: {
          element: "unlockConnectorRequest",
          type: "UnlockConnectorRequest",
          action: "/UnlockConnector",
        },
        response: {
          element: "unlockConnectorResponse",
          type: "UnlockConnectorResponse",
          action: "urn://Ocpp/Cp/2010/08/:ChargePointService:UnlockConnectorResponse",
          alternateActions: ["urn://Ocpp/Cp/2010/08/ChargePointService/UnlockConnectorResponse"],
        },
      },
      Reset: {
        request: { element: "resetRequest", type: "ResetRequest", action: "/Reset" },
        response: {
          element: "resetResponse",
          type: "ResetResponse",
          action: "urn://Ocpp/Cp/2010/08/:ChargePointService:ResetResponse",
          alternateActions: ["urn://Ocpp/Cp/2010/08/ChargePointService/ResetResponse"],
        },
      },
      ChangeAvailability: {
        request: {
          element: "changeAvailabilityRequest",
          type: "ChangeAvailabilityRequest",
          action: "/ChangeAvailability",
        },
        response: {
          element: "changeAvailabilityResponse",
          type: "ChangeAvailabilityResponse",
          action: "urn://Ocpp/Cp/2010/08/:ChargePointService:ChangeAvailabilityResponse",
          alternateActions: ["urn://Ocpp/Cp/2010/08/ChargePointService/ChangeAvailabilityResponse"],
        },
      },
      GetDiagnostics: {
        request: {
          element: "getDiagnosticsRequest",
          type: "GetDiagnosticsRequest",
          action: "/GetDiagnostics",
        },
        response: {
          element: "getDiagnosticsResponse",
          type: "GetDiagnosticsResponse",
          action: "urn://Ocpp/Cp/2010/08/:ChargePointService:GetDiagnosticsResponse",
          alternateActions: ["urn://Ocpp/Cp/2010/08/ChargePointService/GetDiagnosticsResponse"],
        },
      },
      ClearCache: {
        request: { element: "clearCacheRequest", type: "ClearCacheRequest", action: "/ClearCache" },
        response: {
          element: "clearCacheResponse",
          type: "ClearCacheResponse",
          action: "urn://Ocpp/Cp/2010/08/:ChargePointService:ClearCacheResponse",
          alternateActions: ["urn://Ocpp/Cp/2010/08/ChargePointService/ClearCacheResponse"],
        },
      },
      UpdateFirmware: {
        request: {
          element: "updateFirmwareRequest",
          type: "UpdateFirmwareRequest",
          action: "/UpdateFirmware",
        },
        response: {
          element: "updateFirmwareResponse",
          type: "UpdateFirmwareResponse",
          action: "urn://Ocpp/Cp/2010/08/:ChargePointService:UpdateFirmwareResponse",
          alternateActions: ["urn://Ocpp/Cp/2010/08/ChargePointService/UpdateFirmwareResponse"],
        },
      },
      ChangeConfiguration: {
        request: {
          element: "changeConfigurationRequest",
          type: "ChangeConfigurationRequest",
          action: "/ChangeConfiguration",
        },
        response: {
          element: "changeConfigurationResponse",
          type: "ChangeConfigurationResponse",
          action: "urn://Ocpp/Cp/2010/08/:ChargePointService:ChangeConfigurationResponse",
          alternateActions: [
            "urn://Ocpp/Cp/2010/08/ChargePointService/ChangeConfigurationResponse",
          ],
        },
      },
      RemoteStartTransaction: {
        request: {
          element: "remoteStartTransactionRequest",
          type: "RemoteStartTransactionRequest",
          action: "/RemoteStartTransaction",
        },
        response: {
          element: "remoteStartTransactionResponse",
          type: "RemoteStartTransactionResponse",
          action: "urn://Ocpp/Cp/2010/08/:ChargePointService:RemoteStartTransactionResponse",
          alternateActions: [
            "urn://Ocpp/Cp/2010/08/ChargePointService/RemoteStartTransactionResponse",
          ],
        },
      },
      RemoteStopTransaction: {
        request: {
          element: "remoteStopTransactionRequest",
          type: "RemoteStopTransactionRequest",
          action: "/RemoteStopTransaction",
        },
        response: {
          element: "remoteStopTransactionResponse",
          type: "RemoteStopTransactionResponse",
          action: "urn://Ocpp/Cp/2010/08/:ChargePointService:RemoteStopTransactionResponse",
          alternateActions: [
            "urn://Ocpp/Cp/2010/08/ChargePointService/RemoteStopTransactionResponse",
          ],
        },
      },
    },
    types: {
      UnlockConnectorRequest: [{ name: "connectorId", type: "integer" }],
      UnlockConnectorResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected"] },
      ],
      ResetRequest: [{ name: "type", type: "string", enumeration: ["Hard", "Soft"] }],
      ResetResponse: [{ name: "status", type: "string", enumeration: ["Accepted", "Rejected"] }],
      ChangeAvailabilityRequest: [
        { name: "connectorId", type: "integer" },
        { name: "type", type: "string", enumeration: ["Inoperative", "Operative"] },
      ],
      ChangeAvailabilityResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected", "Scheduled"] },
      ],
      GetDiagnosticsRequest: [
        { name: "location", type: "anyURI" },
        { name: "startTime", type: "dateTime", optional: true },
        { name: "stopTime", type: "dateTime", optional: true },
        { name: "retries", type: "integer", optional: true },
        { name: "retryInterval", type: "integer", optional: true },
      ],
      GetDiagnosticsResponse: [{ name: "fileName", type: "string", optional: true }],
      ClearCacheRequest: [],
      ClearCacheResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected"] },
      ],
      UpdateFirmwareRequest: [
        { name: "retrieveDate", type: "dateTime" },
        { name: "location", type: "anyURI" },
        { name: "retries", type: "integer", optional: true },
        { name: "retryInterval", type: "integer", optional: true },
      ],
      UpdateFirmwareResponse: [],
      ChangeConfigurationRequest: [
        { name: "key", type: "string" },
        { name: "value", type: "string" },
      ],
      ChangeConfigurationResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected", "NotSupported"] },
      ],
      RemoteStartTransactionRequest: [{ name: "idTag", type: "string" }],
      RemoteStartTransactionResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected"] },
      ],
      RemoteStopTransactionRequest: [{ name: "transactionId", type: "integer" }],
      RemoteStopTransactionResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected"] },
      ],
    },
  },
} as const;
