// The compression a `connection-opened` event reports (#284): parsed from the
// Sec-WebSocket-Extensions value the handshake negotiated, as the socket
// exposes it, never from what was offered or configured.
import { describe, expect, it } from "vite-plus/test";

import { compressionOf } from "../src/transports/websocket/core/socket.js";
import { isDeepFrozen } from "./deep-frozen.js";
import { clientSocket, reconnectingConnector } from "./websocket-fake-client.js";

describe("compressionOf", () => {
  it("is unknown when the socket cannot tell", () => {
    expect(compressionOf(undefined)).toStrictEqual({ compression: "unknown" });
  });

  it("is none when nothing was negotiated, or no permessage-deflate", () => {
    expect(compressionOf("")).toStrictEqual({ compression: "none" });
    expect(compressionOf(" , ")).toStrictEqual({ compression: "none" });
    expect(compressionOf("x-webkit-deflate-frame")).toStrictEqual({ compression: "none" });
  });

  it("is permessage-deflate, whatever its parameters", () => {
    expect(compressionOf("permessage-deflate")).toStrictEqual({
      compression: "permessage-deflate",
    });
    expect(compressionOf("foo, Permessage-Deflate")).toStrictEqual({
      compression: "permessage-deflate",
    });
    const parsed = compressionOf(
      'permessage-deflate; Server_No_Context_Takeover; server_max_window_bits=9; client_max_window_bits="15"',
    );
    expect(parsed).toStrictEqual({ compression: "permessage-deflate" });
    expect(isDeepFrozen(parsed)).toBe(true);
  });

  it("parses a header of 100,000 parameters in linear time", () => {
    const parameters = "; a".repeat(100_000);
    expect(compressionOf(`permessage-deflate${parameters}`)).toStrictEqual({
      compression: "permessage-deflate",
    });
    expect(compressionOf(`permessage-deflate${parameters}; =9`)).toStrictEqual({
      compression: "unknown",
    });
  });

  it("is unknown when the header does not parse", () => {
    for (const malformed of [
      "permessage-deflate;",
      "permessage deflate",
      "permessage-deflate; =9",
      "permessage-deflate; server_max_window_bits=",
      'permessage-deflate; server_max_window_bits="9',
      "permessage-deflate; server_max_window_bits=9 9",
      "permessage-deflate, ;x",
    ]) {
      expect(compressionOf(malformed)).toStrictEqual({ compression: "unknown" });
    }
  });
});

describe("the compression of connection-opened", () => {
  it("reports unknown from a custom socket without extensions", async () => {
    const { told, connect, open } = reconnectingConnector();
    const connecting = connect();
    open(0);
    expect((await connecting).ok).toBe(true);
    expect(told.find(({ type }) => type === "connection-opened")).toMatchObject({
      compression: "unknown",
    });
  });

  it("never copies the peer's extension header into an event", async () => {
    const { told, connect, opened } = reconnectingConnector();
    const connecting = connect();
    const socket = {
      ...clientSocket().socket,
      extensions: "permessage-deflate; leak_canary_284=leak-canary-284; server_max_window_bits=10",
    };
    opened[0]?.done({ kind: "open", socket });
    expect((await connecting).ok).toBe(true);
    const event = told.find(({ type }) => type === "connection-opened");
    expect(event).toMatchObject({ compression: "permessage-deflate" });
    expect(isDeepFrozen(event)).toBe(true);
    expect(JSON.stringify(told)).not.toContain("canary");
  });
});
