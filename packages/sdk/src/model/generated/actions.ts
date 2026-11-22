// This file is generated, do not edit.
// Regenerate with: node scripts/generate-model.mjs --write
// formatVersion: 1
// inventorySha256: 18720eb16a43b34c23ae7de45c09948a66d84bef1c54209e5c3fc198ba75ddef
// directionRulesSha256: bc9410ad2c75e3e5c334456f2ab70f0798a4d4f9a295878b6d7673234c633179

export const actionCatalog = {
  "1.6": {
    Authorize: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    BootNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    CancelReservation: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ChangeAvailability: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ChangeConfiguration: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearCache: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearChargingProfile: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    DataTransfer: {
      CALL: [
        { sender: "cp", receiver: "csms" },
        { sender: "csms", receiver: "cp" },
      ],
      SEND: [],
    },
    DiagnosticsStatusNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    FirmwareStatusNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    GetCompositeSchedule: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetConfiguration: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetDiagnostics: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetLocalListVersion: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    Heartbeat: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    MeterValues: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    RemoteStartTransaction: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    RemoteStopTransaction: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ReserveNow: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    Reset: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SendLocalList: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetChargingProfile: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    StartTransaction: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    StatusNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    StopTransaction: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    TriggerMessage: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    UnlockConnector: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    UpdateFirmware: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
  },
  "2.0.1": {
    Authorize: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    BootNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    CancelReservation: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    CertificateSigned: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ChangeAvailability: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearCache: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearChargingProfile: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearDisplayMessage: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearVariableMonitoring: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearedChargingLimit: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    CostUpdated: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    CustomerInformation: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    DataTransfer: {
      CALL: [
        { sender: "cp", receiver: "csms" },
        { sender: "csms", receiver: "cp" },
      ],
      SEND: [],
    },
    DeleteCertificate: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    FirmwareStatusNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    Get15118EVCertificate: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    GetBaseReport: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetCertificateStatus: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    GetChargingProfiles: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetCompositeSchedule: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetDisplayMessages: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetInstalledCertificateIds: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetLocalListVersion: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetLog: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetMonitoringReport: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetReport: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetTransactionStatus: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetVariables: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    Heartbeat: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    InstallCertificate: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    LogStatusNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    MeterValues: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyChargingLimit: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyCustomerInformation: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyDisplayMessages: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyEVChargingNeeds: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyEVChargingSchedule: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyEvent: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyMonitoringReport: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyReport: {
      CALL: [{ sender: "cp", receiver: "csms" }],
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
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    RequestStartTransaction: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    RequestStopTransaction: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ReservationStatusUpdate: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    ReserveNow: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    Reset: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SecurityEventNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    SendLocalList: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetChargingProfile: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetDisplayMessage: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetMonitoringBase: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetMonitoringLevel: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetNetworkProfile: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetVariableMonitoring: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetVariables: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SignCertificate: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    StatusNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    TransactionEvent: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    TriggerMessage: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    UnlockConnector: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    UnpublishFirmware: {
      CALL: [{ sender: "csms", receiver: "local-controller" }],
      SEND: [],
    },
    UpdateFirmware: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
  },
  "2.1": {
    AFRRSignal: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    AdjustPeriodicEventStream: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    Authorize: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    BatterySwap: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    BootNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    CancelReservation: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    CertificateSigned: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ChangeAvailability: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ChangeTransactionTariff: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearCache: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearChargingProfile: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearDERControl: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearDisplayMessage: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearTariffs: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearVariableMonitoring: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ClearedChargingLimit: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    ClosePeriodicEventStream: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    CostUpdated: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    CustomerInformation: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    DataTransfer: {
      CALL: [
        { sender: "cp", receiver: "csms" },
        { sender: "csms", receiver: "cp" },
      ],
      SEND: [],
    },
    DeleteCertificate: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    FirmwareStatusNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    Get15118EVCertificate: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    GetBaseReport: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetCertificateChainStatus: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    GetCertificateStatus: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    GetChargingProfiles: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetCompositeSchedule: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetDERControl: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetDisplayMessages: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetInstalledCertificateIds: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetLocalListVersion: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetLog: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetMonitoringReport: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetPeriodicEventStream: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetReport: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetTariffs: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetTransactionStatus: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    GetVariables: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    Heartbeat: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    InstallCertificate: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    LogStatusNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    MeterValues: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyAllowedEnergyTransfer: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    NotifyChargingLimit: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyCustomerInformation: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyDERAlarm: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyDERStartStop: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyDisplayMessages: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyEVChargingNeeds: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyEVChargingSchedule: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyEvent: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyMonitoringReport: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyPeriodicEventStream: {
      CALL: [],
      SEND: [{ sender: "cp", receiver: "csms" }],
    },
    NotifyPriorityCharging: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyReport: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifySettlement: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    NotifyWebPaymentStarted: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    OpenPeriodicEventStream: {
      CALL: [{ sender: "cp", receiver: "csms" }],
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
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    ReportChargingProfiles: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    ReportDERControl: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    RequestBatterySwap: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    RequestStartTransaction: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    RequestStopTransaction: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    ReservationStatusUpdate: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    ReserveNow: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    Reset: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SecurityEventNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    SendLocalList: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetChargingProfile: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetDERControl: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetDefaultTariff: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetDisplayMessage: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetMonitoringBase: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetMonitoringLevel: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetNetworkProfile: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetVariableMonitoring: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SetVariables: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    SignCertificate: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    StatusNotification: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    TransactionEvent: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
    TriggerMessage: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    UnlockConnector: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    UnpublishFirmware: {
      CALL: [{ sender: "csms", receiver: "local-controller" }],
      SEND: [],
    },
    UpdateDynamicSchedule: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    UpdateFirmware: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    UsePriorityCharging: {
      CALL: [{ sender: "csms", receiver: "cp" }],
      SEND: [],
    },
    VatNumberValidation: {
      CALL: [{ sender: "cp", receiver: "csms" }],
      SEND: [],
    },
  },
} as const;
