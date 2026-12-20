// This file is generated, do not edit.
// Regenerate with: node scripts/generate-soap-dialects.mjs --wsdl-dir <dir> --write
// formatVersion: 3
// csms: OCPP_CentralSystemService_1.5_FINAL.wsdl.wsdl sha256 fb7ad5464cb3aab7ebc903a7c90dd7462ff07b8de8181c72be9f876c791e2c1d
// station: OCPP_ChargePointService_1.5_FINAL.wsdl.wsdl sha256 aff848dad98d9216b348181db53c7fb8b1e76305473fa604726f897e92f9b6e5

// OCPP 1.5 SOAP services: the CSMS's (CentralSystemService) and the
// station's (ChargePointService), as the pinned WSDLs define them.
export const services = {
  csms: {
    namespace: "urn://Ocpp/Cs/2012/06/",
    portType: "CentralSystemService",
    operations: {
      Authorize: {
        request: { element: "authorizeRequest", type: "AuthorizeRequest", action: "/Authorize" },
        response: {
          element: "authorizeResponse",
          type: "AuthorizeResponse",
          action: "/AuthorizeResponse",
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
          action: "/StartTransactionResponse",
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
          action: "/StopTransactionResponse",
        },
      },
      Heartbeat: {
        request: { element: "heartbeatRequest", type: "HeartbeatRequest", action: "/Heartbeat" },
        response: {
          element: "heartbeatResponse",
          type: "HeartbeatResponse",
          action: "/HeartbeatResponse",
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
          action: "/MeterValuesResponse",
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
          action: "/BootNotificationResponse",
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
          action: "/StatusNotificationResponse",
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
          action: "/FirmwareStatusNotificationResponse",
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
          action: "/DiagnosticsStatusNotificationResponse",
        },
      },
      DataTransfer: {
        request: {
          element: "dataTransferRequest",
          type: "DataTransferRequest",
          action: "/DataTransfer",
        },
        response: {
          element: "dataTransferResponse",
          type: "DataTransferResponse",
          action: "/DataTransferResponse",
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
        { name: "parentIdTag", type: "string", optional: true, maxLength: 20 },
      ],
      AuthorizeRequest: [{ name: "idTag", type: "string", maxLength: 20 }],
      AuthorizeResponse: [{ name: "idTagInfo", type: "IdTagInfo" }],
      StartTransactionRequest: [
        { name: "connectorId", type: "integer" },
        { name: "idTag", type: "string", maxLength: 20 },
        { name: "timestamp", type: "dateTime" },
        { name: "meterStart", type: "integer" },
        { name: "reservationId", type: "integer", optional: true },
      ],
      StartTransactionResponse: [
        { name: "transactionId", type: "integer" },
        { name: "idTagInfo", type: "IdTagInfo" },
      ],
      TransactionData: [{ name: "values", type: "MeterValue", optional: true, list: true }],
      StopTransactionRequest: [
        { name: "transactionId", type: "integer" },
        { name: "idTag", type: "string", optional: true, maxLength: 20 },
        { name: "timestamp", type: "dateTime" },
        { name: "meterStop", type: "integer" },
        { name: "transactionData", type: "TransactionData", optional: true, list: true },
      ],
      StopTransactionResponse: [{ name: "idTagInfo", type: "IdTagInfo", optional: true }],
      HeartbeatRequest: [],
      HeartbeatResponse: [{ name: "currentTime", type: "dateTime" }],
      "MeterValue/value": [
        { name: "value", type: "string", text: true },
        {
          name: "context",
          type: "string",
          attribute: true,
          optional: true,
          enumeration: [
            "Interruption.Begin",
            "Interruption.End",
            "Sample.Clock",
            "Sample.Periodic",
            "Transaction.Begin",
            "Transaction.End",
          ],
        },
        {
          name: "format",
          type: "string",
          attribute: true,
          optional: true,
          enumeration: ["Raw", "SignedData"],
        },
        {
          name: "measurand",
          type: "string",
          attribute: true,
          optional: true,
          enumeration: [
            "Energy.Active.Export.Register",
            "Energy.Active.Import.Register",
            "Energy.Reactive.Export.Register",
            "Energy.Reactive.Import.Register",
            "Energy.Active.Export.Interval",
            "Energy.Active.Import.Interval",
            "Energy.Reactive.Export.Interval",
            "Energy.Reactive.Import.Interval",
            "Power.Active.Export",
            "Power.Active.Import",
            "Power.Reactive.Export",
            "Power.Reactive.Import",
            "Current.Export",
            "Current.Import",
            "Voltage",
            "Temperature",
          ],
        },
        {
          name: "location",
          type: "string",
          attribute: true,
          optional: true,
          enumeration: ["Inlet", "Outlet", "Body"],
        },
        {
          name: "unit",
          type: "string",
          attribute: true,
          optional: true,
          enumeration: [
            "Wh",
            "kWh",
            "varh",
            "kvarh",
            "W",
            "kW",
            "var",
            "kvar",
            "Amp",
            "Volt",
            "Celsius",
          ],
        },
      ],
      MeterValue: [
        { name: "timestamp", type: "dateTime" },
        { name: "value", type: "MeterValue/value", list: true },
      ],
      MeterValuesRequest: [
        { name: "connectorId", type: "integer" },
        { name: "transactionId", type: "integer", optional: true },
        { name: "values", type: "MeterValue", optional: true, list: true },
      ],
      MeterValuesResponse: [],
      BootNotificationRequest: [
        { name: "chargePointVendor", type: "string", maxLength: 20 },
        { name: "chargePointModel", type: "string", maxLength: 20 },
        { name: "chargePointSerialNumber", type: "string", optional: true, maxLength: 25 },
        { name: "chargeBoxSerialNumber", type: "string", optional: true, maxLength: 25 },
        { name: "firmwareVersion", type: "string", optional: true, maxLength: 50 },
        { name: "iccid", type: "string", optional: true, maxLength: 20 },
        { name: "imsi", type: "string", optional: true, maxLength: 20 },
        { name: "meterType", type: "string", optional: true, maxLength: 25 },
        { name: "meterSerialNumber", type: "string", optional: true, maxLength: 25 },
      ],
      BootNotificationResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected"] },
        { name: "currentTime", type: "dateTime" },
        { name: "heartbeatInterval", type: "integer" },
      ],
      StatusNotificationRequest: [
        { name: "connectorId", type: "integer" },
        {
          name: "status",
          type: "string",
          enumeration: ["Available", "Occupied", "Faulted", "Unavailable", "Reserved"],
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
            "GroundFailure",
            "OverCurrentFailure",
            "UnderVoltage",
            "WeakSignal",
            "OtherError",
          ],
        },
        { name: "info", type: "string", optional: true },
        { name: "timestamp", type: "dateTime", optional: true },
        { name: "vendorId", type: "string", optional: true },
        { name: "vendorErrorCode", type: "string", optional: true },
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
      DataTransferRequest: [
        { name: "vendorId", type: "string" },
        { name: "messageId", type: "string", optional: true },
        { name: "data", type: "string", optional: true },
      ],
      DataTransferResponse: [
        {
          name: "status",
          type: "string",
          enumeration: ["Accepted", "Rejected", "UnknownMessageId", "UnknownVendorId"],
        },
        { name: "data", type: "string", optional: true },
      ],
    },
  },
  station: {
    namespace: "urn://Ocpp/Cp/2012/06/",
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
          action: "/UnlockConnectorResponse",
        },
      },
      Reset: {
        request: { element: "resetRequest", type: "ResetRequest", action: "/Reset" },
        response: { element: "resetResponse", type: "ResetResponse", action: "/ResetResponse" },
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
          action: "/ChangeAvailabilityResponse",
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
          action: "/GetDiagnosticsResponse",
        },
      },
      ClearCache: {
        request: { element: "clearCacheRequest", type: "ClearCacheRequest", action: "/ClearCache" },
        response: {
          element: "clearCacheResponse",
          type: "ClearCacheResponse",
          action: "/ClearCacheResponse",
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
          action: "/UpdateFirmwareResponse",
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
          action: "/ChangeConfigurationResponse",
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
          action: "/RemoteStartTransactionResponse",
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
          action: "/RemoteStopTransactionResponse",
        },
      },
      CancelReservation: {
        request: {
          element: "cancelReservationRequest",
          type: "CancelReservationRequest",
          action: "/CancelReservation",
        },
        response: {
          element: "cancelReservationResponse",
          type: "CancelReservationResponse",
          action: "/CancelReservationResponse",
        },
      },
      DataTransfer: {
        request: {
          element: "dataTransferRequest",
          type: "DataTransferRequest",
          action: "/DataTransfer",
        },
        response: {
          element: "dataTransferResponse",
          type: "DataTransferResponse",
          action: "/DataTransferResponse",
        },
      },
      GetConfiguration: {
        request: {
          element: "getConfigurationRequest",
          type: "GetConfigurationRequest",
          action: "/GetConfiguration",
        },
        response: {
          element: "getConfigurationResponse",
          type: "GetConfigurationResponse",
          action: "/GetConfigurationResponse",
        },
      },
      GetLocalListVersion: {
        request: {
          element: "getLocalListVersionRequest",
          type: "GetLocalListVersionRequest",
          action: "/GetLocalListVersion",
        },
        response: {
          element: "getLocalListVersionResponse",
          type: "GetLocalListVersionResponse",
          action: "/GetLocalListVersionResponse",
        },
      },
      ReserveNow: {
        request: { element: "reserveNowRequest", type: "ReserveNowRequest", action: "/ReserveNow" },
        response: {
          element: "reserveNowResponse",
          type: "ReserveNowResponse",
          action: "/ReserveNowResponse",
        },
      },
      SendLocalList: {
        request: {
          element: "sendLocalListRequest",
          type: "SendLocalListRequest",
          action: "/SendLocalList",
        },
        response: {
          element: "sendLocalListResponse",
          type: "SendLocalListResponse",
          action: "/SendLocalListResponse",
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
        { name: "parentIdTag", type: "string", optional: true, maxLength: 20 },
      ],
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
      RemoteStartTransactionRequest: [
        { name: "idTag", type: "string", maxLength: 20 },
        { name: "connectorId", type: "integer", optional: true },
      ],
      RemoteStartTransactionResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected"] },
      ],
      RemoteStopTransactionRequest: [{ name: "transactionId", type: "integer" }],
      RemoteStopTransactionResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected"] },
      ],
      CancelReservationRequest: [{ name: "reservationId", type: "integer" }],
      CancelReservationResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected"] },
      ],
      DataTransferRequest: [
        { name: "vendorId", type: "string" },
        { name: "messageId", type: "string", optional: true },
        { name: "data", type: "string", optional: true },
      ],
      DataTransferResponse: [
        {
          name: "status",
          type: "string",
          enumeration: ["Accepted", "Rejected", "UnknownMessageId", "UnknownVendorId"],
        },
        { name: "data", type: "string", optional: true },
      ],
      GetConfigurationRequest: [{ name: "key", type: "string", optional: true, list: true }],
      KeyValue: [
        { name: "key", type: "string" },
        { name: "readonly", type: "boolean" },
        { name: "value", type: "string", optional: true },
      ],
      GetConfigurationResponse: [
        { name: "configurationKey", type: "KeyValue", optional: true, list: true },
        { name: "unknownKey", type: "string", optional: true, list: true },
      ],
      GetLocalListVersionRequest: [],
      GetLocalListVersionResponse: [{ name: "listVersion", type: "integer" }],
      ReserveNowRequest: [
        { name: "connectorId", type: "integer" },
        { name: "expiryDate", type: "dateTime" },
        { name: "idTag", type: "string", maxLength: 20 },
        { name: "parentIdTag", type: "string", optional: true, maxLength: 20 },
        { name: "reservationId", type: "integer" },
      ],
      ReserveNowResponse: [
        {
          name: "status",
          type: "string",
          enumeration: ["Accepted", "Faulted", "Occupied", "Rejected", "Unavailable"],
        },
      ],
      AuthorisationData: [
        { name: "idTag", type: "string", maxLength: 20 },
        { name: "idTagInfo", type: "IdTagInfo", optional: true },
      ],
      SendLocalListRequest: [
        { name: "updateType", type: "string", enumeration: ["Differential", "Full"] },
        { name: "listVersion", type: "integer" },
        { name: "localAuthorisationList", type: "AuthorisationData", optional: true, list: true },
        { name: "hash", type: "string", optional: true },
      ],
      SendLocalListResponse: [
        {
          name: "status",
          type: "string",
          enumeration: ["Accepted", "Failed", "HashError", "NotSupported", "VersionMismatch"],
        },
        { name: "hash", type: "string", optional: true },
      ],
    },
  },
} as const;
