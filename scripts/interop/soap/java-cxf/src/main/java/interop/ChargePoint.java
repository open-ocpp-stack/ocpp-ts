package interop;

import jakarta.jws.WebService;
import java.util.concurrent.CountDownLatch;
import ocpp.cp._2015._10.*;

/**
 * The ChargePointService of the CXF station: GetConfiguration and Reset
 * answered, every other operation refused by an exception, which CXF sends as
 * a Receiver Fault of its own (an undeclared fault: the WSDLs declare none).
 * Each request is told as a call-received event, and counted.
 */
@WebService(
    serviceName = "ChargePointService",
    portName = "ChargePointServiceSoap12",
    targetNamespace = "urn://Ocpp/Cp/2015/10/",
    endpointInterface = "ocpp.cp._2015._10.ChargePointService")
public class ChargePoint implements ChargePointService {
  private final CountDownLatch received;

  ChargePoint(CountDownLatch received) {
    this.received = received;
  }

  private void received(String action) {
    Events.emit("call-received", "action", action);
    received.countDown();
  }

  @Override
  public CancelReservationResponse cancelReservation(CancelReservationRequest parameters, String chargeBoxIdentity) {
    received("CancelReservation");
    throw new UnsupportedOperationException("CancelReservation is not implemented by the interop station");
  }

  @Override
  public ChangeAvailabilityResponse changeAvailability(ChangeAvailabilityRequest parameters, String chargeBoxIdentity) {
    received("ChangeAvailability");
    throw new UnsupportedOperationException("ChangeAvailability is not implemented by the interop station");
  }

  @Override
  public ChangeConfigurationResponse changeConfiguration(ChangeConfigurationRequest parameters, String chargeBoxIdentity) {
    received("ChangeConfiguration");
    throw new UnsupportedOperationException("ChangeConfiguration is not implemented by the interop station");
  }

  @Override
  public ClearCacheResponse clearCache(ClearCacheRequest parameters, String chargeBoxIdentity) {
    received("ClearCache");
    throw new UnsupportedOperationException("ClearCache is not implemented by the interop station");
  }

  @Override
  public ClearChargingProfileResponse clearChargingProfile(ClearChargingProfileRequest parameters, String chargeBoxIdentity) {
    received("ClearChargingProfile");
    throw new UnsupportedOperationException("ClearChargingProfile is not implemented by the interop station");
  }

  @Override
  public DataTransferResponse dataTransfer(DataTransferRequest parameters, String chargeBoxIdentity) {
    received("DataTransfer");
    throw new UnsupportedOperationException("DataTransfer is not implemented by the interop station");
  }

  @Override
  public GetCompositeScheduleResponse getCompositeSchedule(GetCompositeScheduleRequest parameters, String chargeBoxIdentity) {
    received("GetCompositeSchedule");
    throw new UnsupportedOperationException("GetCompositeSchedule is not implemented by the interop station");
  }

  @Override
  public GetConfigurationResponse getConfiguration(GetConfigurationRequest parameters, String chargeBoxIdentity) {
    received("GetConfiguration");
    GetConfigurationResponse response = new GetConfigurationResponse();
    KeyValue interval = new KeyValue();
    interval.setKey("HeartbeatInterval");
    interval.setReadonly(false);
    interval.setValue("300");
    response.getConfigurationKey().add(interval);
    return response;
  }

  @Override
  public GetDiagnosticsResponse getDiagnostics(GetDiagnosticsRequest parameters, String chargeBoxIdentity) {
    received("GetDiagnostics");
    throw new UnsupportedOperationException("GetDiagnostics is not implemented by the interop station");
  }

  @Override
  public GetLocalListVersionResponse getLocalListVersion(GetLocalListVersionRequest parameters, String chargeBoxIdentity) {
    received("GetLocalListVersion");
    throw new UnsupportedOperationException("GetLocalListVersion is not implemented by the interop station");
  }

  @Override
  public RemoteStartTransactionResponse remoteStartTransaction(RemoteStartTransactionRequest parameters, String chargeBoxIdentity) {
    received("RemoteStartTransaction");
    throw new UnsupportedOperationException("RemoteStartTransaction is not implemented by the interop station");
  }

  @Override
  public RemoteStopTransactionResponse remoteStopTransaction(RemoteStopTransactionRequest parameters, String chargeBoxIdentity) {
    received("RemoteStopTransaction");
    throw new UnsupportedOperationException("RemoteStopTransaction is not implemented by the interop station");
  }

  @Override
  public ReserveNowResponse reserveNow(ReserveNowRequest parameters, String chargeBoxIdentity) {
    received("ReserveNow");
    throw new UnsupportedOperationException("ReserveNow is not implemented by the interop station");
  }

  @Override
  public ResetResponse reset(ResetRequest parameters, String chargeBoxIdentity) {
    received("Reset");
    ResetResponse response = new ResetResponse();
    response.setStatus(ResetStatus.ACCEPTED);
    return response;
  }

  @Override
  public SendLocalListResponse sendLocalList(SendLocalListRequest parameters, String chargeBoxIdentity) {
    received("SendLocalList");
    throw new UnsupportedOperationException("SendLocalList is not implemented by the interop station");
  }

  @Override
  public SetChargingProfileResponse setChargingProfile(SetChargingProfileRequest parameters, String chargeBoxIdentity) {
    received("SetChargingProfile");
    throw new UnsupportedOperationException("SetChargingProfile is not implemented by the interop station");
  }

  @Override
  public TriggerMessageResponse triggerMessage(TriggerMessageRequest parameters, String chargeBoxIdentity) {
    received("TriggerMessage");
    throw new UnsupportedOperationException("TriggerMessage is not implemented by the interop station");
  }

  @Override
  public UnlockConnectorResponse unlockConnector(UnlockConnectorRequest parameters, String chargeBoxIdentity) {
    received("UnlockConnector");
    throw new UnsupportedOperationException("UnlockConnector is not implemented by the interop station");
  }

  @Override
  public UpdateFirmwareResponse updateFirmware(UpdateFirmwareRequest parameters, String chargeBoxIdentity) {
    received("UpdateFirmware");
    throw new UnsupportedOperationException("UpdateFirmware is not implemented by the interop station");
  }
}
