// This file is generated, do not edit.
// Regenerate with: node scripts/generate-soap-dialects.mjs --wsdl-dir <dir> --write
// formatVersion: 3
// csms: OCPP_CentralSystemService_1.6.wsdl sha256 7362c69bb8dcb62e9e6fd5d8fca6fd77bcdadbcc9d487df5032b7986e28e9a69
// station: OCPP_ChargePointService_1.6.wsdl sha256 f01cbe77d6f49e4db36956e9d201c4e8634de3f8c96434fc6a159841dd658331

// OCPP 1.6 SOAP services: the CSMS's (CentralSystemService) and the
// station's (ChargePointService), as the pinned WSDLs define them.
export const services = {
  csms: {
    namespace: "urn://Ocpp/Cs/2015/10/",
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
      StopTransactionRequest: [
        { name: "transactionId", type: "integer" },
        { name: "idTag", type: "string", optional: true, maxLength: 20 },
        { name: "timestamp", type: "dateTime" },
        { name: "meterStop", type: "integer" },
        {
          name: "reason",
          type: "string",
          optional: true,
          enumeration: [
            "EmergencyStop",
            "EVDisconnected",
            "HardReset",
            "Local",
            "Other",
            "PowerLoss",
            "Reboot",
            "Remote",
            "SoftReset",
            "UnlockCommand",
            "DeAuthorized",
          ],
        },
        { name: "transactionData", type: "MeterValue", optional: true, list: true },
      ],
      StopTransactionResponse: [{ name: "idTagInfo", type: "IdTagInfo", optional: true }],
      HeartbeatRequest: [],
      HeartbeatResponse: [{ name: "currentTime", type: "dateTime" }],
      SampledValue: [
        { name: "value", type: "string" },
        {
          name: "context",
          type: "string",
          optional: true,
          enumeration: [
            "Interruption.Begin",
            "Interruption.End",
            "Other",
            "Sample.Clock",
            "Sample.Periodic",
            "Transaction.Begin",
            "Transaction.End",
            "Trigger",
          ],
        },
        { name: "format", type: "string", optional: true, enumeration: ["Raw", "SignedData"] },
        {
          name: "measurand",
          type: "string",
          optional: true,
          enumeration: [
            "Current.Export",
            "Current.Import",
            "Current.Offered",
            "Energy.Active.Export.Register",
            "Energy.Active.Import.Register",
            "Energy.Reactive.Export.Register",
            "Energy.Reactive.Import.Register",
            "Energy.Active.Export.Interval",
            "Energy.Active.Import.Interval",
            "Energy.Reactive.Export.Interval",
            "Energy.Reactive.Import.Interval",
            "Frequency",
            "Power.Active.Export",
            "Power.Active.Import",
            "Power.Factor",
            "Power.Offered",
            "Power.Reactive.Export",
            "Power.Reactive.Import",
            "RPM",
            "SoC",
            "Temperature",
            "Voltage",
          ],
        },
        {
          name: "phase",
          type: "string",
          optional: true,
          enumeration: ["L1", "L2", "L3", "N", "L1-N", "L2-N", "L3-N", "L1-L2", "L2-L3", "L3-L1"],
        },
        {
          name: "location",
          type: "string",
          optional: true,
          enumeration: ["Body", "Cable", "EV", "Inlet", "Outlet"],
        },
        {
          name: "unit",
          type: "string",
          optional: true,
          enumeration: [
            "Celsius",
            "Fahrenheit",
            "Wh",
            "kWh",
            "varh",
            "kvarh",
            "W",
            "kW",
            "VA",
            "kVA",
            "var",
            "kvar",
            "A",
            "V",
            "K",
            "Percent",
          ],
        },
      ],
      MeterValue: [
        { name: "timestamp", type: "dateTime" },
        { name: "sampledValue", type: "SampledValue", list: true },
      ],
      MeterValuesRequest: [
        { name: "connectorId", type: "integer" },
        { name: "transactionId", type: "integer", optional: true },
        { name: "meterValue", type: "MeterValue", optional: true, list: true },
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
        { name: "status", type: "string", enumeration: ["Accepted", "Pending", "Rejected"] },
        { name: "currentTime", type: "dateTime" },
        { name: "interval", type: "integer" },
      ],
      StatusNotificationRequest: [
        { name: "connectorId", type: "integer" },
        {
          name: "status",
          type: "string",
          enumeration: [
            "Available",
            "Preparing",
            "Charging",
            "SuspendedEV",
            "SuspendedEVSE",
            "Finishing",
            "Reserved",
            "Faulted",
            "Unavailable",
          ],
        },
        {
          name: "errorCode",
          type: "string",
          enumeration: [
            "ConnectorLockFailure",
            "EVCommunicationError",
            "GroundFailure",
            "HighTemperature",
            "InternalError",
            "LocalListConflict",
            "NoError",
            "OtherError",
            "OverCurrentFailure",
            "OverVoltage",
            "PowerMeterFailure",
            "PowerSwitchFailure",
            "ReaderFailure",
            "ResetFailure",
            "UnderVoltage",
            "WeakSignal",
          ],
        },
        { name: "info", type: "string", optional: true, maxLength: 50 },
        { name: "timestamp", type: "dateTime", optional: true },
        { name: "vendorId", type: "string", optional: true, maxLength: 255 },
        { name: "vendorErrorCode", type: "string", optional: true, maxLength: 50 },
      ],
      StatusNotificationResponse: [],
      FirmwareStatusNotificationRequest: [
        {
          name: "status",
          type: "string",
          enumeration: [
            "Downloaded",
            "DownloadFailed",
            "Downloading",
            "Idle",
            "InstallationFailed",
            "Installed",
            "Installing",
          ],
        },
      ],
      FirmwareStatusNotificationResponse: [],
      DiagnosticsStatusNotificationRequest: [
        {
          name: "status",
          type: "string",
          enumeration: ["Idle", "Uploaded", "UploadFailed", "Uploading"],
        },
      ],
      DiagnosticsStatusNotificationResponse: [],
      DataTransferRequest: [
        { name: "vendorId", type: "string", maxLength: 255 },
        { name: "messageId", type: "string", optional: true, maxLength: 50 },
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
    namespace: "urn://Ocpp/Cp/2015/10/",
    portType: "ChargePointService",
    operations: {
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
      ClearCache: {
        request: { element: "clearCacheRequest", type: "ClearCacheRequest", action: "/ClearCache" },
        response: {
          element: "clearCacheResponse",
          type: "ClearCacheResponse",
          action: "/ClearCacheResponse",
        },
      },
      ClearChargingProfile: {
        request: {
          element: "clearChargingProfileRequest",
          type: "ClearChargingProfileRequest",
          action: "/ClearChargingProfile",
        },
        response: {
          element: "clearChargingProfileResponse",
          type: "ClearChargingProfileResponse",
          action: "/ClearChargingProfileResponse",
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
      GetCompositeSchedule: {
        request: {
          element: "getCompositeScheduleRequest",
          type: "GetCompositeScheduleRequest",
          action: "/GetCompositeSchedule",
        },
        response: {
          element: "getCompositeScheduleResponse",
          type: "GetCompositeScheduleResponse",
          action: "/GetCompositeScheduleResponse",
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
      Reset: {
        request: { element: "resetRequest", type: "ResetRequest", action: "/Reset" },
        response: { element: "resetResponse", type: "ResetResponse", action: "/ResetResponse" },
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
      SetChargingProfile: {
        request: {
          element: "setChargingProfileRequest",
          type: "SetChargingProfileRequest",
          action: "/SetChargingProfile",
        },
        response: {
          element: "setChargingProfileResponse",
          type: "SetChargingProfileResponse",
          action: "/SetChargingProfileResponse",
        },
      },
      TriggerMessage: {
        request: {
          element: "triggerMessageRequest",
          type: "TriggerMessageRequest",
          action: "/TriggerMessage",
        },
        response: {
          element: "triggerMessageResponse",
          type: "TriggerMessageResponse",
          action: "/TriggerMessageResponse",
        },
      },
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
        {
          name: "status",
          type: "string",
          enumeration: ["Unlocked", "UnlockFailed", "NotSupported"],
        },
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
      GetDiagnosticsResponse: [
        { name: "fileName", type: "string", optional: true, maxLength: 255 },
      ],
      ClearCacheRequest: [],
      ClearCacheResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected"] },
      ],
      ClearChargingProfileRequest: [
        { name: "id", type: "integer", optional: true },
        { name: "connectorId", type: "integer", optional: true },
        {
          name: "chargingProfilePurpose",
          type: "string",
          optional: true,
          enumeration: ["ChargePointMaxProfile", "TxDefaultProfile", "TxProfile"],
        },
        { name: "stackLevel", type: "integer", optional: true },
      ],
      ClearChargingProfileResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Unknown"] },
      ],
      UpdateFirmwareRequest: [
        { name: "retrieveDate", type: "dateTime" },
        { name: "location", type: "anyURI" },
        { name: "retries", type: "integer", optional: true },
        { name: "retryInterval", type: "integer", optional: true },
      ],
      UpdateFirmwareResponse: [],
      ChangeConfigurationRequest: [
        { name: "key", type: "string", maxLength: 50 },
        { name: "value", type: "string", maxLength: 500 },
      ],
      ChangeConfigurationResponse: [
        {
          name: "status",
          type: "string",
          enumeration: ["Accepted", "NotSupported", "RebootRequired", "Rejected"],
        },
      ],
      RemoteStartTransactionRequest: [
        { name: "connectorId", type: "integer", optional: true },
        { name: "idTag", type: "string", maxLength: 20 },
        { name: "chargingProfile", type: "ChargingProfile", optional: true },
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
        { name: "vendorId", type: "string", maxLength: 255 },
        { name: "messageId", type: "string", optional: true, maxLength: 50 },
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
      GetConfigurationRequest: [
        { name: "key", type: "string", optional: true, list: true, maxLength: 50 },
      ],
      KeyValue: [
        { name: "key", type: "string", maxLength: 50 },
        { name: "readonly", type: "boolean" },
        { name: "value", type: "string", optional: true, maxLength: 500 },
      ],
      GetConfigurationResponse: [
        { name: "configurationKey", type: "KeyValue", optional: true, list: true },
        { name: "unknownKey", type: "string", optional: true, list: true, maxLength: 50 },
      ],
      GetLocalListVersionRequest: [],
      GetLocalListVersionResponse: [{ name: "listVersion", type: "integer" }],
      ChargingSchedulePeriod: [
        { name: "startPeriod", type: "integer" },
        { name: "limit", type: "decimal", fractionDigits: 1 },
        { name: "numberPhases", type: "integer", optional: true },
      ],
      ChargingSchedule: [
        { name: "duration", type: "integer", optional: true },
        { name: "startSchedule", type: "dateTime", optional: true },
        { name: "chargingRateUnit", type: "string", enumeration: ["W", "A"] },
        { name: "chargingSchedulePeriod", type: "ChargingSchedulePeriod", list: true },
        { name: "minChargingRate", type: "decimal", optional: true, fractionDigits: 1 },
      ],
      GetCompositeScheduleRequest: [
        { name: "connectorId", type: "integer" },
        { name: "duration", type: "integer" },
        { name: "chargingRateUnit", type: "string", optional: true, enumeration: ["W", "A"] },
      ],
      GetCompositeScheduleResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected"] },
        { name: "connectorId", type: "integer", optional: true },
        { name: "scheduleStart", type: "dateTime", optional: true },
        { name: "chargingSchedule", type: "ChargingSchedule", optional: true },
      ],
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
      AuthorizationData: [
        { name: "idTag", type: "string", maxLength: 20 },
        { name: "idTagInfo", type: "IdTagInfo", optional: true },
      ],
      SendLocalListRequest: [
        { name: "listVersion", type: "integer" },
        { name: "localAuthorizationList", type: "AuthorizationData", optional: true, list: true },
        { name: "updateType", type: "string", enumeration: ["Differential", "Full"] },
      ],
      SendLocalListResponse: [
        {
          name: "status",
          type: "string",
          enumeration: ["Accepted", "Failed", "NotSupported", "VersionMismatch"],
        },
      ],
      ChargingProfile: [
        { name: "chargingProfileId", type: "integer" },
        { name: "transactionId", type: "integer", optional: true },
        { name: "stackLevel", type: "integer" },
        {
          name: "chargingProfilePurpose",
          type: "string",
          enumeration: ["ChargePointMaxProfile", "TxDefaultProfile", "TxProfile"],
        },
        {
          name: "chargingProfileKind",
          type: "string",
          enumeration: ["Absolute", "Recurring", "Relative"],
        },
        {
          name: "recurrencyKind",
          type: "string",
          optional: true,
          enumeration: ["Daily", "Weekly"],
        },
        { name: "validFrom", type: "dateTime", optional: true },
        { name: "validTo", type: "dateTime", optional: true },
        { name: "chargingSchedule", type: "ChargingSchedule" },
      ],
      SetChargingProfileRequest: [
        { name: "connectorId", type: "integer" },
        { name: "csChargingProfiles", type: "ChargingProfile" },
      ],
      SetChargingProfileResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected", "NotSupported"] },
      ],
      TriggerMessageRequest: [
        {
          name: "requestedMessage",
          type: "string",
          enumeration: [
            "BootNotification",
            "DiagnosticsStatusNotification",
            "FirmwareStatusNotification",
            "Heartbeat",
            "MeterValues",
            "StatusNotification",
          ],
        },
        { name: "connectorId", type: "integer", optional: true },
      ],
      TriggerMessageResponse: [
        { name: "status", type: "string", enumeration: ["Accepted", "Rejected", "NotImplemented"] },
      ],
    },
  },
} as const;
