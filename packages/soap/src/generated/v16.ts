// This file is generated, do not edit.
// Regenerate with: node scripts/generate-soap-dialects.mjs --wsdl-dir <dir> --write
// formatVersion: 1
// csms: OCPP_CentralSystemService_1.6.wsdl sha256 7362c69bb8dcb62e9e6fd5d8fca6fd77bcdadbcc9d487df5032b7986e28e9a69
// station: OCPP_ChargePointService_1.6.wsdl sha256 f01cbe77d6f49e4db36956e9d201c4e8634de3f8c96434fc6a159841dd658331

// OCPP 1.6 SOAP services: the CSMS's (CentralSystemService) and the
// station's (ChargePointService), as the pinned WSDLs define them.
export const services = {
  csms: {
    namespace: "urn://Ocpp/Cs/2015/10/",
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
        { name: "status", type: "string" },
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
        { name: "reservationId", type: "integer", optional: true },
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
        { name: "reason", type: "string", optional: true },
        { name: "transactionData", type: "MeterValue", optional: true, list: true },
      ],
      StopTransactionResponse: [{ name: "idTagInfo", type: "IdTagInfo", optional: true }],
      HeartbeatRequest: [],
      HeartbeatResponse: [{ name: "currentTime", type: "dateTime" }],
      SampledValue: [
        { name: "value", type: "string" },
        { name: "context", type: "string", optional: true },
        { name: "format", type: "string", optional: true },
        { name: "measurand", type: "string", optional: true },
        { name: "phase", type: "string", optional: true },
        { name: "location", type: "string", optional: true },
        { name: "unit", type: "string", optional: true },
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
        { name: "status", type: "string" },
        { name: "currentTime", type: "dateTime" },
        { name: "interval", type: "integer" },
      ],
      StatusNotificationRequest: [
        { name: "connectorId", type: "integer" },
        { name: "status", type: "string" },
        { name: "errorCode", type: "string" },
        { name: "info", type: "string", optional: true },
        { name: "timestamp", type: "dateTime", optional: true },
        { name: "vendorId", type: "string", optional: true },
        { name: "vendorErrorCode", type: "string", optional: true },
      ],
      StatusNotificationResponse: [],
      FirmwareStatusNotificationRequest: [{ name: "status", type: "string" }],
      FirmwareStatusNotificationResponse: [],
      DiagnosticsStatusNotificationRequest: [{ name: "status", type: "string" }],
      DiagnosticsStatusNotificationResponse: [],
      DataTransferRequest: [
        { name: "vendorId", type: "string" },
        { name: "messageId", type: "string", optional: true },
        { name: "data", type: "string", optional: true },
      ],
      DataTransferResponse: [
        { name: "status", type: "string" },
        { name: "data", type: "string", optional: true },
      ],
    },
  },
  station: {
    namespace: "urn://Ocpp/Cp/2015/10/",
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
        { name: "status", type: "string" },
        { name: "expiryDate", type: "dateTime", optional: true },
        { name: "parentIdTag", type: "string", optional: true },
      ],
      UnlockConnectorRequest: [{ name: "connectorId", type: "integer" }],
      UnlockConnectorResponse: [{ name: "status", type: "string" }],
      ResetRequest: [{ name: "type", type: "string" }],
      ResetResponse: [{ name: "status", type: "string" }],
      ChangeAvailabilityRequest: [
        { name: "connectorId", type: "integer" },
        { name: "type", type: "string" },
      ],
      ChangeAvailabilityResponse: [{ name: "status", type: "string" }],
      GetDiagnosticsRequest: [
        { name: "location", type: "string" },
        { name: "startTime", type: "dateTime", optional: true },
        { name: "stopTime", type: "dateTime", optional: true },
        { name: "retries", type: "integer", optional: true },
        { name: "retryInterval", type: "integer", optional: true },
      ],
      GetDiagnosticsResponse: [{ name: "fileName", type: "string", optional: true }],
      ClearCacheRequest: [],
      ClearCacheResponse: [{ name: "status", type: "string" }],
      ClearChargingProfileRequest: [
        { name: "id", type: "integer", optional: true },
        { name: "connectorId", type: "integer", optional: true },
        { name: "chargingProfilePurpose", type: "string", optional: true },
        { name: "stackLevel", type: "integer", optional: true },
      ],
      ClearChargingProfileResponse: [{ name: "status", type: "string" }],
      UpdateFirmwareRequest: [
        { name: "retrieveDate", type: "dateTime" },
        { name: "location", type: "string" },
        { name: "retries", type: "integer", optional: true },
        { name: "retryInterval", type: "integer", optional: true },
      ],
      UpdateFirmwareResponse: [],
      ChangeConfigurationRequest: [
        { name: "key", type: "string" },
        { name: "value", type: "string" },
      ],
      ChangeConfigurationResponse: [{ name: "status", type: "string" }],
      RemoteStartTransactionRequest: [
        { name: "connectorId", type: "integer", optional: true },
        { name: "idTag", type: "string" },
        { name: "chargingProfile", type: "ChargingProfile", optional: true },
      ],
      RemoteStartTransactionResponse: [{ name: "status", type: "string" }],
      RemoteStopTransactionRequest: [{ name: "transactionId", type: "integer" }],
      RemoteStopTransactionResponse: [{ name: "status", type: "string" }],
      CancelReservationRequest: [{ name: "reservationId", type: "integer" }],
      CancelReservationResponse: [{ name: "status", type: "string" }],
      DataTransferRequest: [
        { name: "vendorId", type: "string" },
        { name: "messageId", type: "string", optional: true },
        { name: "data", type: "string", optional: true },
      ],
      DataTransferResponse: [
        { name: "status", type: "string" },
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
      ChargingSchedulePeriod: [
        { name: "startPeriod", type: "integer" },
        { name: "limit", type: "decimal" },
        { name: "numberPhases", type: "integer", optional: true },
      ],
      ChargingSchedule: [
        { name: "duration", type: "integer", optional: true },
        { name: "startSchedule", type: "dateTime", optional: true },
        { name: "chargingRateUnit", type: "string" },
        { name: "chargingSchedulePeriod", type: "ChargingSchedulePeriod", list: true },
        { name: "minChargingRate", type: "decimal", optional: true },
      ],
      GetCompositeScheduleRequest: [
        { name: "connectorId", type: "integer" },
        { name: "duration", type: "integer" },
        { name: "chargingRateUnit", type: "string", optional: true },
      ],
      GetCompositeScheduleResponse: [
        { name: "status", type: "string" },
        { name: "connectorId", type: "integer", optional: true },
        { name: "scheduleStart", type: "dateTime", optional: true },
        { name: "chargingSchedule", type: "ChargingSchedule", optional: true },
      ],
      ReserveNowRequest: [
        { name: "connectorId", type: "integer" },
        { name: "expiryDate", type: "dateTime" },
        { name: "idTag", type: "string" },
        { name: "parentIdTag", type: "string", optional: true },
        { name: "reservationId", type: "integer" },
      ],
      ReserveNowResponse: [{ name: "status", type: "string" }],
      AuthorizationData: [
        { name: "idTag", type: "string" },
        { name: "idTagInfo", type: "IdTagInfo", optional: true },
      ],
      SendLocalListRequest: [
        { name: "listVersion", type: "integer" },
        { name: "localAuthorizationList", type: "AuthorizationData", optional: true, list: true },
        { name: "updateType", type: "string" },
      ],
      SendLocalListResponse: [{ name: "status", type: "string" }],
      ChargingProfile: [
        { name: "chargingProfileId", type: "integer" },
        { name: "transactionId", type: "integer", optional: true },
        { name: "stackLevel", type: "integer" },
        { name: "chargingProfilePurpose", type: "string" },
        { name: "chargingProfileKind", type: "string" },
        { name: "recurrencyKind", type: "string", optional: true },
        { name: "validFrom", type: "dateTime", optional: true },
        { name: "validTo", type: "dateTime", optional: true },
        { name: "chargingSchedule", type: "ChargingSchedule" },
      ],
      SetChargingProfileRequest: [
        { name: "connectorId", type: "integer" },
        { name: "csChargingProfiles", type: "ChargingProfile" },
      ],
      SetChargingProfileResponse: [{ name: "status", type: "string" }],
      TriggerMessageRequest: [
        { name: "requestedMessage", type: "string" },
        { name: "connectorId", type: "integer", optional: true },
      ],
      TriggerMessageResponse: [{ name: "status", type: "string" }],
    },
  },
} as const;
