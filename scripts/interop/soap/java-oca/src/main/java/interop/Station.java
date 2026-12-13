package interop;

import eu.chargetime.ocpp.ClientEvents;
import eu.chargetime.ocpp.SOAPClient;
import eu.chargetime.ocpp.feature.profile.ClientCoreEventHandler;
import eu.chargetime.ocpp.feature.profile.ClientCoreProfile;
import eu.chargetime.ocpp.model.Confirmation;
import eu.chargetime.ocpp.model.Request;
import eu.chargetime.ocpp.model.core.*;
import java.net.URL;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * A Java-OCA-OCPP 1.6S station CP1 calling CSMS_URL, its own service on
 * OWN_URL. It sends a BootNotification and a Heartbeat, each waited for at most
 * TIMEOUT_MS, and tells their outcome and every request of the CSMS as events.
 */
public final class Station {
  public static void main(String[] args) throws Exception {
    String csms = args[0];
    URL own = new URL(args[1]);
    long timeoutMs = Long.parseLong(args[2]);
    ClientCoreProfile core =
        new ClientCoreProfile(
            new ClientCoreEventHandler() {
              public ChangeAvailabilityConfirmation handleChangeAvailabilityRequest(
                  ChangeAvailabilityRequest r) {
                return null;
              }

              public GetConfigurationConfirmation handleGetConfigurationRequest(
                  GetConfigurationRequest r) {
                return null;
              }

              public ChangeConfigurationConfirmation handleChangeConfigurationRequest(
                  ChangeConfigurationRequest r) {
                return null;
              }

              public ClearCacheConfirmation handleClearCacheRequest(ClearCacheRequest r) {
                return null;
              }

              public DataTransferConfirmation handleDataTransferRequest(DataTransferRequest r) {
                return null;
              }

              public RemoteStartTransactionConfirmation handleRemoteStartTransactionRequest(
                  RemoteStartTransactionRequest r) {
                return null;
              }

              public RemoteStopTransactionConfirmation handleRemoteStopTransactionRequest(
                  RemoteStopTransactionRequest r) {
                return null;
              }

              public ResetConfirmation handleResetRequest(ResetRequest r) {
                Events.emit("call-received", "action", "Reset");
                return new ResetConfirmation(ResetStatus.Accepted);
              }

              public UnlockConnectorConfirmation handleUnlockConnectorRequest(
                  UnlockConnectorRequest r) {
                return null;
              }
            });
    SOAPClient client = new SOAPClient("CP1", own, core);
    client.connect(
        csms,
        new ClientEvents() {
          public void connectionOpened() {}

          public void connectionClosed() {}
        });
    send(client, "BootNotification", core.createBootNotificationRequest("Java-OCA-OCPP", "interop"), timeoutMs);
    send(client, "Heartbeat", core.createHeartbeatRequest(), timeoutMs);
    client.disconnect();
    Events.emit("done");
    System.exit(0);
  }

  private static void send(SOAPClient client, String action, Request request, long timeoutMs) {
    try {
      Confirmation answer =
          client.send(request).toCompletableFuture().get(timeoutMs, TimeUnit.MILLISECONDS);
      Events.emit(
          "call-result",
          "action",
          action,
          "outcome",
          "confirmation",
          "confirmation",
          answer.getClass().getSimpleName());
    } catch (TimeoutException e) {
      Events.emit("call-result", "action", action, "outcome", "timeout");
    } catch (ExecutionException e) {
      Events.emit("call-result", "action", action, "outcome", "error", "error", e.getCause().getClass().getSimpleName());
    } catch (Exception e) {
      Events.emit("call-result", "action", action, "outcome", "error", "error", e.getClass().getSimpleName());
    }
  }
}
