// The negative matrix of #33 over OCPP-S: a Lab peer (sendLabHttp,
// createLabHttpServer) against an endpoint of this package, in both roles,
// over real HTTP on the loopback. Each row sends one invalid exchange, or gives
// one invalid answer, and states what the wire carried back and what the
// application saw, with the T case it is evidence for. After each row, a valid
// exchange still succeeds: the endpoint is unharmed. Not an OCA certification:
// the verdicts are this package's documented answers (docs/soap.md,
// "Endpoints", "The channel of a session", "Refusals"), observed.
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vite-plus/test";
import { createLabHttpServer, sendLabHttp } from "@open-ocpp-stack/ocpp-ts/lab";
import type { LabHttpAnswer, LabHttpRequestEntry } from "@open-ocpp-stack/ocpp-ts/lab";
import { call, onCall } from "@open-ocpp-stack/ocpp-ts/rpc";

import {
  decodeSoap,
  encodeSoapFault,
  encodeSoapRequest,
  encodeSoapResponse,
  soapContentType,
} from "../src/index.js";
import type { SoapMessage } from "../src/index.js";
import { createSoapCsms, createSoapStation, defineSoapOffer } from "../src/transport.js";
import type { SoapCsmsOptions, SoapHttpRequest, SoapHttpResponse } from "../src/transport.js";
import { dialect } from "../src/v16.js";

const soap16 = defineSoapOffer();
const boot = { chargePointVendor: "Example", chargePointModel: "A" } as const;
const accepted = {
  status: "Accepted",
  currentTime: "2026-01-01T00:00:00.000Z",
  interval: 600,
} as const;
const heartbeat = { currentTime: "2026-01-01T00:00:00.000Z" } as const;
const csmsOps = dialect.services.csms.operations;
const stationOps = dialect.services.station.operations;

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

/** A Node listener for a runtime-neutral `handle`, as a host server would write it. */
const asListener =
  (handle: (request: SoapHttpRequest) => Promise<SoapHttpResponse>) =>
  async (request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const bytes = new Uint8Array(Buffer.concat(chunks));
    const answer = await handle({
      method: request.method ?? "GET",
      headers: {
        get: (name) => {
          const value = request.headers[name.toLowerCase()];
          return Array.isArray(value) ? value.join(", ") : (value ?? null);
        },
      },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
    });
    response.writeHead(answer.status, answer.headers).end(answer.body);
  };

/** Serves `listener` on the loopback; its base URL, closed after the test. */
async function serve(listener: (request: IncomingMessage, response: ServerResponse) => void) {
  const server: Server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/ocpp`;
}

let ids = 0;
const nextId = () => {
  ids += 1;
  return `urn:uuid:00000000-0000-4000-8000-${String(ids).padStart(12, "0")}`;
};

const encoded = (written: { ok: boolean; value?: string }) => {
  if (!written.ok || written.value === undefined) throw new Error("not encoded");
  return written.value;
};

/** `text` with `from` replaced once: a change that matches nothing fails the test, never passes it. */
function swap(text: string, from: string | RegExp, to: string) {
  const changed = text.replace(from, to);
  if (changed === text) throw new Error(`nothing matched ${String(from)}`);
  return changed;
}

/** What came back: a bare status, or the status, the code and the subcodes of a Fault. */
function verdict(status: number, text: string, role: "csms" | "station") {
  if (text === "") return { status };
  const decoded = decodeSoap(dialect, text, { role });
  if (!decoded.ok) return { status, unreadable: decoded.error.reason };
  if (decoded.value.kind !== "fault") return { status, kind: decoded.value.kind };
  const { code, subcodes } = decoded.value.fault;
  return { status, code, subcodes: subcodes.map(({ local }) => local) };
}

const failureOf = (outcome: unknown) =>
  (outcome as { ok: boolean; error?: { kind: string } }).ok
    ? "ok"
    : (outcome as { error: { kind: string } }).error.kind;

/** A request of the station to the CSMS, as the codec writes it. */
function stationRequest(
  url: string,
  options: { action?: "BootNotification" | "Heartbeat"; from?: string } = {},
) {
  const action = options.action ?? "BootNotification";
  return {
    text: encoded(
      encodeSoapRequest(dialect, {
        sender: "station",
        action,
        chargeBoxIdentity: "LAB1",
        payload: (action === "BootNotification" ? boot : {}) as never,
        addressing: {
          to: url,
          messageId: nextId(),
          ...(options.from !== undefined && { from: options.from }),
        },
      }),
    ),
    contentType: soapContentType(csmsOps[action]!.request.action),
  };
}

describe("CSMS under test: a Lab station against the SOAP CSMS", () => {
  async function setup() {
    const handled: string[] = [];
    const csms = createSoapCsms({
      offers: [soap16],
      authenticate: () => ({}),
      authorizeIdentity: () => true,
      acceptCallback: () => true,
      allowInsecureHttp: true,
      onSession: (session) => {
        onCall(session, "BootNotification", () => {
          handled.push("BootNotification");
          return accepted;
        });
        onCall(session, "Heartbeat", () => {
          handled.push("Heartbeat");
          return heartbeat;
        });
      },
    });
    cleanups.push(() => csms.close());
    const url = await serve(asListener((request) => csms.handle(request)));
    /** Sends one body and gives the verdict of its answer. */
    const send = async (body: string | undefined, contentType: string | null, method = "POST") => {
      const exchange = await sendLabHttp({
        url,
        ...(body !== undefined && { body }),
        contentType,
        method,
        timeoutMs: 5000,
      });
      if (!exchange.ok) throw new Error(exchange.error.kind);
      return verdict(exchange.value.response.status, exchange.value.response.text(), "station");
    };
    return { url, send, handled };
  }

  const boot12 = (url: string) => stationRequest(url);
  // [T case, what the station sends, how it is sent, what the CSMS answers]
  const rows: readonly (readonly [
    string,
    string,
    (url: string) => { body: string | undefined; contentType: string | null; method?: string },
    unknown,
  ])[] = [
    [
      "T35",
      "a body that is no XML",
      (url) => ({ body: "<Envelope", contentType: boot12(url).contentType }),
      { status: 400, code: "Sender", subcodes: [] },
    ],
    [
      "T35",
      "a document with a DOCTYPE",
      (url) => {
        const { text, contentType } = boot12(url);
        return { body: `<!DOCTYPE x []>${text}`, contentType };
      },
      { status: 400, code: "Sender", subcodes: [] },
    ],
    [
      "T35",
      "a SOAP 1.1 envelope",
      (url) => {
        const { text, contentType } = boot12(url);
        return {
          body: swap(
            text,
            'xmlns:s="http://www.w3.org/2003/05/soap-envelope"',
            'xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"',
          ),
          contentType,
        };
      },
      { status: 500, code: "VersionMismatch", subcodes: [] },
    ],
    [
      "T35",
      "a header block it must understand and does not",
      (url) => {
        const { text, contentType } = boot12(url);
        return {
          body: swap(
            text,
            "</s:Header>",
            '<x:Unknown xmlns:x="urn:lab" s:mustUnderstand="true"/></s:Header>',
          ),
          contentType,
        };
      },
      { status: 500, code: "MustUnderstand", subcodes: [] },
    ],
    [
      "T31",
      "a BootNotification whose body breaks its XSD sequence",
      (url) => {
        const { text, contentType } = boot12(url);
        return {
          body: swap(text, /<o:chargePointVendor>[^<]*<\/o:chargePointVendor>/, ""),
          contentType,
        };
      },
      { status: 400, code: "Sender", subcodes: [] },
    ],
    [
      "T30",
      "an Action no operation of the service has",
      (url) => {
        const { text } = boot12(url);
        return {
          body: swap(text, "/BootNotification<", "/VendorThing<"),
          contentType: soapContentType("/VendorThing"),
        };
      },
      { status: 400, code: "Sender", subcodes: ["ActionNotSupported"] },
    ],
    [
      "T34",
      "a request of the CSMS's own service (Reset)",
      (url) => ({
        body: encoded(
          encodeSoapRequest(dialect, {
            sender: "csms",
            action: "Reset",
            chargeBoxIdentity: "LAB1",
            payload: { type: "Soft" },
            addressing: { to: url, messageId: nextId() },
          }),
        ),
        contentType: soapContentType(stationOps.Reset!.request.action),
      }),
      { status: 400, code: "Sender", subcodes: ["ActionNotSupported"] },
    ],
    [
      "T35",
      "an Action that is another operation's",
      (url) => {
        const { text } = boot12(url);
        return {
          body: swap(text, "/BootNotification<", "/Heartbeat<"),
          contentType: soapContentType(csmsOps.Heartbeat!.request.action),
        };
      },
      { status: 400, code: "Sender", subcodes: [] },
    ],
    [
      "T35",
      "a response no request is waiting for, whose Action is no request's",
      (url) => ({
        body: encoded(
          encodeSoapResponse(dialect, {
            requester: "station",
            action: "BootNotification",
            payload: accepted,
            addressing: { relatesTo: nextId(), to: url },
          }),
        ),
        contentType: soapContentType(csmsOps.BootNotification!.response.action),
      }),
      { status: 400, code: "Sender", subcodes: ["ActionNotSupported"] },
    ],
    [
      "T35",
      "a Content-Type action other than the envelope's",
      (url) => ({
        body: boot12(url).text,
        contentType: soapContentType(csmsOps.Heartbeat!.request.action),
      }),
      { status: 400, code: "Sender", subcodes: [] },
    ],
    [
      "T35",
      "a body that is not SOAP 1.2",
      (url) => ({ body: boot12(url).text, contentType: "text/xml; charset=utf-8" }),
      { status: 415 },
    ],
    [
      "T35",
      "a GET",
      () => ({ body: undefined, contentType: null, method: "GET" }),
      { status: 405 },
    ],
  ];

  it.each(rows)("%s: answers %s as documented, and calls no handler", async (...row) => {
    const [, , request, expected] = row;
    const { url, send, handled } = await setup();
    const { body, contentType, method } = request(url);
    expect(await send(body, contentType, method)).toEqual(expected);
    expect(handled).toEqual([]);
    // The endpoint is unharmed: a valid request is still answered.
    const valid = stationRequest(url);
    expect(await send(valid.text, valid.contentType)).toEqual({ status: 200, kind: "response" });
    expect(handled).toEqual(["BootNotification"]);
  });
});

/** A Lab peer that answers every request with what the test hands it, recorded. */
async function labPeer(role: "csms" | "station") {
  const answers: ((request: Extract<SoapMessage, { kind: "request" }>) => LabHttpAnswer)[] = [];
  const lab = createLabHttpServer({
    onRequest: (entry: LabHttpRequestEntry) => {
      const decoded = decodeSoap(dialect, entry.text(), { role });
      if (!decoded.ok || decoded.value.kind !== "request") return { status: 400 };
      const answer = answers.shift();
      if (answer === undefined) return { status: 202 };
      return answer(decoded.value);
    },
  });
  cleanups.push(() => lab.stop());
  const url = await serve(lab.listener);
  return { url, lab, answers };
}

/** A whole SOAP answer: an envelope on its status, with its own Content-Type action. */
const soapAnswer = (status: number, body: string, action: string): LabHttpAnswer => ({
  status,
  headers: [["content-type", soapContentType(action)]],
  body,
});

/** A correct response to `request`, or one made wrong by `change`. */
function responseTo(
  requester: "csms" | "station",
  action: string,
  payload: object,
  request: Extract<SoapMessage, { kind: "request" }>,
  change: { relatesTo?: string; action?: string } = {},
) {
  const service = requester === "station" ? csmsOps : stationOps;
  const written = encoded(
    encodeSoapResponse(dialect, {
      requester,
      action: action as never,
      payload: payload as never,
      addressing: { relatesTo: change.relatesTo ?? request.addressing.messageId },
    }),
  );
  const own = service[action]!.response.action;
  return change.action === undefined
    ? soapAnswer(200, written, own)
    : soapAnswer(200, swap(written, `>${own}<`, `>${change.action}<`), change.action);
}

const faultTo = (
  request: Extract<SoapMessage, { kind: "request" }>,
  code: "Sender" | "Receiver",
  status: number,
) =>
  soapAnswer(
    status,
    encoded(
      encodeSoapFault({
        code,
        reason: "Refused by the Lab",
        addressing: { relatesTo: request.addressing.messageId },
      }),
    ),
    "http://www.w3.org/2005/08/addressing/soap/fault",
  );

// [T case, how the Lab answers the SDK's CALL, the outcome the application sees]
type AnswerRow = readonly [
  string,
  string,
  (request: Extract<SoapMessage, { kind: "request" }>) => LabHttpAnswer,
  string,
];

describe("station under test: the SOAP station against a Lab CSMS", () => {
  async function setup() {
    const peer = await labPeer("csms");
    const station = createSoapStation({
      offers: [soap16],
      identity: "CP1",
      csmsUrl: peer.url,
      allowInsecureHttp: true,
      authenticate: () => ({}),
      deadlines: { responseMs: 500 },
    });
    cleanups.push(() => station.close());
    return { ...peer, session: station.session };
  }

  const heartbeatAnswer = (request: Extract<SoapMessage, { kind: "request" }>) =>
    responseTo("station", "Heartbeat", heartbeat, request);
  const rows: readonly AnswerRow[] = [
    [
      "T34",
      "a response related to another MessageID",
      (request) => responseTo("station", "Heartbeat", heartbeat, request, { relatesTo: nextId() }),
      "invalid-response",
    ],
    [
      "T34",
      "a response of another operation",
      (request) =>
        responseTo("station", "Heartbeat", heartbeat, request, {
          action: csmsOps.Authorize!.response.action,
        }),
      "invalid-response",
    ],
    [
      "T34",
      "a response whose payload breaks its schema",
      (request) => {
        const answer = heartbeatAnswer(request);
        return {
          ...answer,
          body: swap(String(answer.body), /<o:currentTime>[^<]*/, "<o:currentTime>later"),
        };
      },
      "invalid-response",
    ],
    [
      "T34",
      "a correlated Receiver Fault on 500",
      (request) => faultTo(request, "Receiver", 500),
      "remote",
    ],
    [
      "T34",
      "a Sender Fault off 400",
      (request) => faultTo(request, "Sender", 500),
      "invalid-response",
    ],
    [
      "T35",
      "a 500 that is no SOAP",
      () => ({ status: 500, headers: [["content-type", "text/plain"]], body: "oops" }),
      "outcome-unknown",
    ],
    [
      "T35",
      "a redirect, never followed",
      () => ({ status: 302, headers: [["location", "http://127.0.0.1:9/elsewhere"]] }),
      "outcome-unknown",
    ],
    [
      "T34",
      "no answer within the deadline",
      () => new Promise(() => {}) as never,
      "outcome-unknown",
    ],
  ];

  it.each(rows)("%s: ends its CALL on %s as documented", async (...row) => {
    const [, , answer, expected] = row;
    const { session, answers, lab } = await setup();
    answers.push(answer);
    expect(failureOf(await call(session, "Heartbeat", {}))).toBe(expected);
    // One request reached the Lab: a redirect is answered, never followed.
    expect(lab.captured().filter((entry) => entry.kind === "request")).toHaveLength(1);
    // The session is unharmed: the next CALL is answered.
    answers.push(heartbeatAnswer);
    expect(await call(session, "Heartbeat", {})).toEqual({ ok: true, value: heartbeat });
  });
});

describe("CSMS under test: the SOAP CSMS calling back a Lab station", () => {
  async function setup() {
    const peer = await labPeer("station");
    let session!: Parameters<
      NonNullable<SoapCsmsOptions<readonly [typeof soap16]>["onSession"]>
    >[0];
    const csms = createSoapCsms({
      offers: [soap16],
      authenticate: () => ({}),
      authorizeIdentity: () => true,
      acceptCallback: (_identity, url) => url === peer.url,
      allowInsecureHttp: true,
      deadlines: { responseMs: 500 },
      onSession: (given) => {
        session = given;
        onCall(given, "BootNotification", () => accepted);
      },
    });
    cleanups.push(() => csms.close());
    const url = await serve(asListener((request) => csms.handle(request)));
    // The Lab station boots, advertising its own service as its callback.
    const booted = stationRequest(url, { from: peer.url });
    const exchange = await sendLabHttp({
      url,
      body: booted.text,
      contentType: booted.contentType,
      timeoutMs: 5000,
    });
    expect(exchange.ok && exchange.value.response.status).toBe(200);
    return { ...peer, session };
  }

  const resetAnswer = (request: Extract<SoapMessage, { kind: "request" }>) =>
    responseTo("csms", "Reset", { status: "Accepted" }, request);
  const rows: readonly AnswerRow[] = [
    [
      "T34",
      "a response related to another MessageID",
      (request) =>
        responseTo("csms", "Reset", { status: "Accepted" }, request, { relatesTo: nextId() }),
      "invalid-response",
    ],
    [
      "T34",
      "a response whose payload breaks its schema",
      (request) => {
        const answer = resetAnswer(request);
        return { ...answer, body: swap(String(answer.body), ">Accepted<", ">Maybe<") };
      },
      "invalid-response",
    ],
    [
      "T34",
      "a correlated Receiver Fault on 500",
      (request) => faultTo(request, "Receiver", 500),
      "remote",
    ],
    [
      "T35",
      "a 500 that is no SOAP",
      () => ({ status: 500, headers: [["content-type", "text/plain"]], body: "oops" }),
      "outcome-unknown",
    ],
    [
      "T35",
      "a redirect, never followed",
      () => ({ status: 307, headers: [["location", "http://127.0.0.1:9/elsewhere"]] }),
      "outcome-unknown",
    ],
    [
      "T34",
      "no answer within the deadline",
      () => new Promise(() => {}) as never,
      "outcome-unknown",
    ],
  ];

  it.each(rows)("%s: ends its callback on %s as documented", async (...row) => {
    const [, , answer, expected] = row;
    const { session, answers, lab } = await setup();
    answers.push(answer);
    expect(failureOf(await call(session, "Reset", { type: "Soft" }))).toBe(expected);
    // One request reached the Lab: a redirect is answered, never followed.
    expect(lab.captured().filter((entry) => entry.kind === "request")).toHaveLength(1);
    // The session is unharmed: the next callback is answered.
    answers.push(resetAnswer);
    expect(await call(session, "Reset", { type: "Soft" })).toEqual({
      ok: true,
      value: { status: "Accepted" },
    });
  });
});
