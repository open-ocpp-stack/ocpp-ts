// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// inventorySha256: 8b5c4aedef07a3a11181ec702b3106f852b156a5f8ee9b8080d05bb35002c57e
// directionRulesSha256: c75351fccf2d66dfc13c39fbf78e54726f61983321876b967cfcbf227d3ea73a

export const actionCatalog = {
  "1.2": {
    Authorize: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    BootNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    ChangeAvailability: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ChangeConfiguration: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearCache: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    DiagnosticsStatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    FirmwareStatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    GetDiagnostics: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    Heartbeat: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    MeterValues: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    RemoteStartTransaction: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    RemoteStopTransaction: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    Reset: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    StartTransaction: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    StatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    StopTransaction: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    UnlockConnector: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    UpdateFirmware: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
  },
  "1.5": {
    Authorize: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    BootNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    CancelReservation: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ChangeAvailability: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ChangeConfiguration: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearCache: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    DataTransfer: {
      CALL: [
        { sender: "station", receiver: "csms" },
        { sender: "csms", receiver: "station" },
      ],
      SEND: [],
    },
    DiagnosticsStatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    FirmwareStatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    GetConfiguration: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetDiagnostics: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetLocalListVersion: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    Heartbeat: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    MeterValues: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    RemoteStartTransaction: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    RemoteStopTransaction: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ReserveNow: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    Reset: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SendLocalList: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    StartTransaction: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    StatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    StopTransaction: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    UnlockConnector: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    UpdateFirmware: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
  },
  "1.6": {
    Authorize: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    BootNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    CancelReservation: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    CertificateSigned: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ChangeAvailability: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ChangeConfiguration: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearCache: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearChargingProfile: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    DataTransfer: {
      CALL: [
        { sender: "station", receiver: "csms" },
        { sender: "csms", receiver: "station" },
      ],
      SEND: [],
    },
    DeleteCertificate: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    DiagnosticsStatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    ExtendedTriggerMessage: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    FirmwareStatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    GetCompositeSchedule: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetConfiguration: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetDiagnostics: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetInstalledCertificateIds: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetLocalListVersion: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetLog: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    Heartbeat: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    InstallCertificate: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    LogStatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    MeterValues: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    RemoteStartTransaction: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    RemoteStopTransaction: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ReserveNow: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    Reset: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SecurityEventNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    SendLocalList: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetChargingProfile: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SignCertificate: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    SignedFirmwareStatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    SignedUpdateFirmware: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    StartTransaction: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    StatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    StopTransaction: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    TriggerMessage: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    UnlockConnector: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    UpdateFirmware: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
  },
  "2.0.1": {
    Authorize: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    BootNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    CancelReservation: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    CertificateSigned: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ChangeAvailability: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearCache: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearChargingProfile: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearDisplayMessage: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearVariableMonitoring: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearedChargingLimit: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    CostUpdated: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    CustomerInformation: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    DataTransfer: {
      CALL: [
        { sender: "station", receiver: "csms" },
        { sender: "csms", receiver: "station" },
      ],
      SEND: [],
    },
    DeleteCertificate: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    FirmwareStatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    Get15118EVCertificate: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    GetBaseReport: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetCertificateStatus: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    GetChargingProfiles: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetCompositeSchedule: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetDisplayMessages: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetInstalledCertificateIds: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetLocalListVersion: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetLog: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetMonitoringReport: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetReport: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetTransactionStatus: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetVariables: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    Heartbeat: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    InstallCertificate: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    LogStatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    MeterValues: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyChargingLimit: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyCustomerInformation: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyDisplayMessages: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyEVChargingNeeds: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyEVChargingSchedule: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyEvent: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyMonitoringReport: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyReport: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    PublishFirmware: {
      CALL: [{ sender: "csms", receiver: "local-controller" }],
      SEND: [],
    },
    PublishFirmwareStatusNotification: {
      CALL: [{ sender: "local-controller", receiver: "csms" }],
      SEND: [],
    },
    ReportChargingProfiles: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    RequestStartTransaction: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    RequestStopTransaction: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ReservationStatusUpdate: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    ReserveNow: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    Reset: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SecurityEventNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    SendLocalList: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetChargingProfile: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetDisplayMessage: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetMonitoringBase: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetMonitoringLevel: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetNetworkProfile: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetVariableMonitoring: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetVariables: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SignCertificate: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    StatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    TransactionEvent: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    TriggerMessage: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    UnlockConnector: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    UnpublishFirmware: {
      CALL: [{ sender: "csms", receiver: "local-controller" }],
      SEND: [],
    },
    UpdateFirmware: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
  },
  "2.1": {
    AFRRSignal: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    AdjustPeriodicEventStream: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    Authorize: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    BatterySwap: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    BootNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    CancelReservation: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    CertificateSigned: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ChangeAvailability: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ChangeTransactionTariff: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearCache: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearChargingProfile: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearDERControl: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearDisplayMessage: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearTariffs: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearVariableMonitoring: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ClearedChargingLimit: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    ClosePeriodicEventStream: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    CostUpdated: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    CustomerInformation: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    DataTransfer: {
      CALL: [
        { sender: "station", receiver: "csms" },
        { sender: "csms", receiver: "station" },
      ],
      SEND: [],
    },
    DeleteCertificate: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    FirmwareStatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    Get15118EVCertificate: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    GetBaseReport: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetCertificateChainStatus: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    GetCertificateStatus: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    GetChargingProfiles: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetCompositeSchedule: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetDERControl: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetDisplayMessages: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetInstalledCertificateIds: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetLocalListVersion: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetLog: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetMonitoringReport: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetPeriodicEventStream: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetReport: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetTariffs: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetTransactionStatus: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    GetVariables: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    Heartbeat: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    InstallCertificate: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    LogStatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    MeterValues: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyAllowedEnergyTransfer: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    NotifyChargingLimit: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyCustomerInformation: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyDERAlarm: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyDERStartStop: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyDisplayMessages: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyEVChargingNeeds: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyEVChargingSchedule: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyEvent: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyMonitoringReport: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyPeriodicEventStream: {
      CALL: [],
      SEND: [{ sender: "station", receiver: "csms" }],
    },
    NotifyPriorityCharging: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyReport: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifySettlement: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    NotifyWebPaymentStarted: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    OpenPeriodicEventStream: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    PublishFirmware: {
      CALL: [{ sender: "csms", receiver: "local-controller" }],
      SEND: [],
    },
    PublishFirmwareStatusNotification: {
      CALL: [{ sender: "local-controller", receiver: "csms" }],
      SEND: [],
    },
    PullDynamicScheduleUpdate: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    ReportChargingProfiles: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    ReportDERControl: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    RequestBatterySwap: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    RequestStartTransaction: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    RequestStopTransaction: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    ReservationStatusUpdate: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    ReserveNow: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    Reset: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SecurityEventNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    SendLocalList: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetChargingProfile: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetDERControl: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetDefaultTariff: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetDisplayMessage: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetMonitoringBase: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetMonitoringLevel: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetNetworkProfile: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetVariableMonitoring: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SetVariables: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    SignCertificate: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    StatusNotification: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    TransactionEvent: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
    TriggerMessage: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    UnlockConnector: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    UnpublishFirmware: {
      CALL: [{ sender: "csms", receiver: "local-controller" }],
      SEND: [],
    },
    UpdateDynamicSchedule: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    UpdateFirmware: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    UsePriorityCharging: {
      CALL: [{ sender: "csms", receiver: "station" }],
      SEND: [],
    },
    VatNumberValidation: {
      CALL: [{ sender: "station", receiver: "csms" }],
      SEND: [],
    },
  },
} as const;
