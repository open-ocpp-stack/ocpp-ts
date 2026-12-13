package interop;

import eu.chargetime.ocpp.SOAPServer;
import eu.chargetime.ocpp.ServerEvents;
import eu.chargetime.ocpp.feature.profile.ServerCoreEventHandler;
import eu.chargetime.ocpp.feature.profile.ServerCoreProfile;
import eu.chargetime.ocpp.model.SessionInformation;
import eu.chargetime.ocpp.model.core.*;
import java.time.ZonedDateTime;
import java.util.UUID;

/**
 * A Java-OCA-OCPP 1.6S CSMS on 127.0.0.1:PORT. It answers the core requests of
 * a station and tells each as an event; it never calls back.
 */
public final class Csms {
  public static void main(String[] args) {
    int port = Integer.parseInt(args[0]);
    ServerCoreProfile core =
        new ServerCoreProfile(
            new ServerCoreEventHandler() {
              public AuthorizeConfirmation handleAuthorizeRequest(UUID s, AuthorizeRequest r) {
                return new AuthorizeConfirmation(new IdTagInfo(AuthorizationStatus.Accepted));
              }

              public BootNotificationConfirmation handleBootNotificationRequest(
                  UUID s, BootNotificationRequest r) {
                Events.emit("call-received", "action", "BootNotification");
                return new BootNotificationConfirmation(
                    ZonedDateTime.now(), 300, RegistrationStatus.Accepted);
              }

              public DataTransferConfirmation handleDataTransferRequest(
                  UUID s, DataTransferRequest r) {
                return new DataTransferConfirmation(DataTransferStatus.Rejected);
              }

              public HeartbeatConfirmation handleHeartbeatRequest(UUID s, HeartbeatRequest r) {
                Events.emit("call-received", "action", "Heartbeat");
                return new HeartbeatConfirmation(ZonedDateTime.now());
              }

              public MeterValuesConfirmation handleMeterValuesRequest(
                  UUID s, MeterValuesRequest r) {
                return new MeterValuesConfirmation();
              }

              public StartTransactionConfirmation handleStartTransactionRequest(
                  UUID s, StartTransactionRequest r) {
                return new StartTransactionConfirmation(
                    new IdTagInfo(AuthorizationStatus.Accepted), 1);
              }

              public StatusNotificationConfirmation handleStatusNotificationRequest(
                  UUID s, StatusNotificationRequest r) {
                return new StatusNotificationConfirmation();
              }

              public StopTransactionConfirmation handleStopTransactionRequest(
                  UUID s, StopTransactionRequest r) {
                return new StopTransactionConfirmation();
              }
            });
    SOAPServer server = new SOAPServer(core);
    server.open(
        "127.0.0.1",
        port,
        new ServerEvents() {
          public void authenticateSession(SessionInformation i, String u, byte[] p) {}

          public void newSession(UUID s, SessionInformation i) {
            Events.emit("session-opened", "identity", i.getIdentifier());
          }

          public void lostSession(UUID s) {
            Events.emit("session-lost");
          }
        });
    Events.emit("ready");
  }
}
