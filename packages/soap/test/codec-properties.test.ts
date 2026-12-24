// Properties of the SOAP codec (review of #30): whatever the encoder writes, the
// decoder reads back in the receiving role, with the data it can represent, and
// no text makes the decoder throw. The generators follow the dialect's types;
// the expected values are the payloads given, never the codec's own reading.
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { assertProperty, PROPERTY_TEST_TIMEOUT } from "../../sdk/test/property-settings.js";
import {
  decodeSoap,
  encodeSoapFault,
  encodeSoapRequest,
  encodeSoapResponse,
  WSA_ANONYMOUS,
  type SoapField,
  type SoapService,
} from "../src/index.js";
import { dialect } from "../src/v16.js";

type Role = "csms" | "station";
const peerOf = (role: Role): Role => (role === "csms" ? "station" : "csms");
const XML_WHITESPACE = /^[ \t\r\n]+|[ \t\r\n]+$/;

const isXmlChar = (code: number) =>
  code === 0x9 ||
  code === 0xa ||
  code === 0xd ||
  (code >= 0x20 && code <= 0xd7ff) ||
  (code >= 0xe000 && code <= 0xfffd) ||
  code >= 0x10000;
const isXmlText = (text: string) =>
  [...text].every((char) => {
    const code = char.codePointAt(0)!;
    return isXmlChar(code) && !(code >= 0xd800 && code <= 0xdfff);
  });

// Characters that need escaping or normalization, among any others.
const tricky = fc.constantFrom("\r", "\n", "\r\n", "\t", "<", "&", ">", '"', "'", "]]>", " ", " ");
const xmlString = fc
  .string({ unit: fc.oneof(tricky, fc.string({ unit: "binary", minLength: 1, maxLength: 1 })) })
  .filter(isXmlText);
const two = (min: number, max: number) =>
  fc.integer({ min, max }).map((value) => String(value).padStart(2, "0"));
const dateTime = fc
  .tuple(
    fc.integer({ min: 1, max: 9999 }).map((year) => String(year).padStart(4, "0")),
    two(1, 12),
    two(1, 28),
    two(0, 23),
    two(0, 59),
    two(0, 59),
    fc.option(
      fc.integer({ min: 0, max: 999_999 }).map((n) => `.${n}`),
      { nil: "" },
    ),
    fc.constantFrom("", "Z", "+01:00", "-14:00", "+14:00"),
  )
  .map(([y, mo, d, h, mi, s, f, z]) => `${y}-${mo}-${d}T${h}:${mi}:${s}${f}${z}`);
// A URI the XLink escaping leaves as it is, or one it escapes: an xsd:anyURI either way.
const anyUri = fc.oneof(
  fc.webUrl({ withQueryParameters: true, withFragments: true }),
  fc.constantFrom(
    "",
    "relative/path",
    "../up?q=1",
    "#fragment",
    "urn:x:y",
    "http://[::1]:80/",
    "é ü",
  ),
);
// A decimal of one fraction digit at most, what fractionDigits="1" lets the encoder write.
const tenths = fc.integer({ min: -(10 ** 15), max: 10 ** 15 }).map((n) => n / 10);
const primitives: Record<string, fc.Arbitrary<unknown>> = {
  string: xmlString,
  anyURI: anyUri,
  integer: fc.integer({ min: -(2 ** 31), max: 2 ** 31 - 1 }),
  decimal: fc.double({ noNaN: true, noDefaultInfinity: true }),
  boolean: fc.boolean(),
  dateTime,
};

/** A payload of `type`, valid for the dialect, as a member list it was built from. */
function payloadOf(
  service: SoapService,
  type: string,
  depth = 0,
): fc.Arbitrary<Record<string, unknown>> {
  const fields = service.types[type]!;
  const member = (field: SoapField): fc.Arbitrary<unknown> => {
    const one = Object.hasOwn(service.types, field.type)
      ? fc.constant(null).chain(() => payloadOf(service, field.type, depth + 1))
      : field.fractionDigits === undefined
        ? primitives[field.type]!
        : tenths;
    return field.list
      ? fc.array(one, { minLength: field.optional ? 0 : 1, maxLength: depth > 2 ? 1 : 3 })
      : one;
  };
  return fc.record(Object.fromEntries(fields.map((field) => [field.name, member(field)])), {
    requiredKeys: fields.filter((field) => !field.optional).map((field) => field.name),
  });
}

/** What the decoder reads of a payload: `-0` is `0`, an empty optional list absent. */
function projected(service: SoapService, type: string, value: Record<string, unknown>) {
  const result: Record<string, unknown> = {};
  for (const field of service.types[type]!) {
    if (!Object.hasOwn(value, field.name)) continue;
    const one = (item: unknown) =>
      Object.hasOwn(service.types, field.type)
        ? projected(service, field.type, item as Record<string, unknown>)
        : typeof item === "number"
          ? item + 0
          : item;
    const member = value[field.name];
    if (field.list) {
      if ((member as unknown[]).length > 0) result[field.name] = (member as unknown[]).map(one);
    } else result[field.name] = one(member);
  }
  return result;
}

const address = fc.oneof(
  fc.webUrl(),
  xmlString.filter(
    (text) => text !== "" && !XML_WHITESPACE.test(text) && !/[ \t\r\n]{2}|[\t\r\n]/.test(text),
  ),
);

// Every operation of both services, with the role that calls it.
const operations = (["csms", "station"] as const).flatMap((owner) =>
  Object.entries(dialect.services[owner].operations).map(([action, shape]) => ({
    owner,
    caller: peerOf(owner),
    action,
    shape,
    service: dialect.services[owner],
  })),
);
const operation = fc.constantFrom(...operations);

describe("the SOAP codec", () => {
  it(
    "reads back every request and response it writes, in the receiving role",
    async () => {
      await assertProperty(
        fc.property(
          operation.chain((op) =>
            fc.record({
              op: fc.constant(op),
              request: payloadOf(op.service, op.shape.request.type),
              response: payloadOf(op.service, op.shape.response.type),
              identity: xmlString,
              messageId: address,
              to: address,
              from: fc.option(address, { nil: undefined }),
              replyTo: fc.option(address, { nil: undefined }),
              faultTo: fc.option(address, { nil: undefined }),
              responseId: fc.option(address, { nil: undefined }),
            }),
          ),
          ({
            op,
            request,
            response,
            identity,
            messageId,
            to,
            from,
            replyTo,
            faultTo,
            responseId,
          }) => {
            const addressing = {
              messageId,
              to,
              ...(from === undefined ? {} : { from }),
              ...(replyTo === undefined ? {} : { replyTo }),
              ...(faultTo === undefined ? {} : { faultTo }),
            };
            const written = encodeSoapRequest(dialect, {
              sender: op.caller,
              action: op.action as never,
              chargeBoxIdentity: identity,
              payload: request as never,
              addressing,
            });
            expect(written.ok).toBe(true);
            const read = decodeSoap(dialect, written.ok ? written.value : "", { role: op.owner });
            expect(read).toEqual({
              ok: true,
              value: {
                kind: "request",
                action: op.action,
                sender: op.caller,
                chargeBoxIdentity: identity,
                addressing: {
                  action: op.shape.request.action,
                  replyTo: WSA_ANONYMOUS,
                  ...addressing,
                },
                payload: projected(op.service, op.shape.request.type, request),
              },
            });
            const answer = encodeSoapResponse(dialect, {
              requester: op.caller,
              action: op.action as never,
              payload: response as never,
              addressing: {
                relatesTo: messageId,
                ...(responseId === undefined ? {} : { messageId: responseId }),
              },
            });
            expect(answer.ok).toBe(true);
            expect(decodeSoap(dialect, answer.ok ? answer.value : "", { role: op.caller })).toEqual(
              {
                ok: true,
                value: {
                  kind: "response",
                  action: op.action,
                  addressing: {
                    action: op.shape.response.action,
                    relatesTo: messageId,
                    ...(responseId === undefined ? {} : { messageId: responseId }),
                  },
                  payload: projected(op.service, op.shape.response.type, response),
                },
              },
            );
          },
        ),
        300,
      );
    },
    PROPERTY_TEST_TIMEOUT,
  );

  it(
    "reads back every Fault it writes",
    async () => {
      const subcode = fc.record({
        namespace: address,
        local: fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_.-]{0,8}$/),
      });
      await assertProperty(
        fc.property(
          fc.constantFrom(
            "VersionMismatch",
            "MustUnderstand",
            "DataEncodingUnknown",
            "Sender",
            "Receiver" as const,
          ),
          fc.array(subcode, { maxLength: 3 }),
          xmlString,
          fc.stringMatching(/^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8}){0,2}$/),
          fc.option(fc.record({ relatesTo: address }), { nil: undefined }),
          fc.constantFrom<Role>("csms", "station"),
          (code, subcodes, reason, lang, addressing, role) => {
            const written = encodeSoapFault({
              code,
              subcodes,
              reason,
              lang,
              ...(addressing === undefined ? {} : { addressing }),
            });
            expect(written.ok).toBe(true);
            const read = decodeSoap(dialect, written.ok ? written.value : "", { role });
            expect(read).toEqual({
              ok: true,
              value: {
                kind: "fault",
                addressing:
                  addressing === undefined
                    ? {}
                    : { action: "http://www.w3.org/2005/08/addressing/soap/fault", ...addressing },
                fault: { code, subcodes, reasons: [{ lang, text: reason }], detail: false },
              },
            });
          },
        ),
        500,
      );
    },
    PROPERTY_TEST_TIMEOUT,
  );

  it(
    "reads back whatever it accepts to write, however malformed the input",
    async () => {
      // A valid payload with some members replaced by any value, sparse lists included.
      const loose = (service: SoapService, type: string): fc.Arbitrary<unknown> =>
        fc.oneof(
          { weight: 4, arbitrary: payloadOf(service, type) },
          {
            weight: 1,
            arbitrary: fc.anything({
              withSparseArray: true,
              withNullPrototype: true,
              withBigInt: true,
              withDate: true,
            }),
          },
        );
      const mutated = operation.chain((op) =>
        fc.record({
          op: fc.constant(op),
          payload: payloadOf(op.service, op.shape.request.type).chain((payload) =>
            fc
              .dictionary(
                fc.constantFrom(
                  ...op.service.types[op.shape.request.type]!.map(({ name }) => name),
                  "extra",
                ),
                fc.oneof(
                  fc.anything({ withSparseArray: true }),
                  fc.sparseArray(loose(op.service, op.shape.request.type), { maxLength: 3 }),
                  fc.constantFrom(
                    " 2026-01-01T00:00:00Z",
                    "constructor",
                    "toString",
                    -0,
                    1e-300,
                    Number.NaN,
                  ),
                ),
                { maxKeys: 2 },
              )
              .map((edits) => ({ ...payload, ...edits })),
          ),
          messageId: fc.oneof(address, fc.string({ unit: "binary" })),
          to: fc.oneof(address, fc.string({ unit: "binary" })),
        }),
      );
      await assertProperty(
        fc.property(mutated, ({ op, payload, messageId, to }) => {
          const written = encodeSoapRequest(dialect, {
            sender: op.caller,
            action: op.action as never,
            chargeBoxIdentity: "CP1",
            payload: payload as never,
            addressing: { messageId, to },
          });
          if (!written.ok) return;
          expect(decodeSoap(dialect, written.value, { role: op.owner }).ok).toBe(true);
        }),
        500,
      );
    },
    PROPERTY_TEST_TIMEOUT,
  );

  it(
    "accepts the four lexical forms of xsd:boolean, and no other text",
    async () => {
      const message = (text: string) =>
        `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:a="http://www.w3.org/2005/08/addressing" xmlns:o="urn://Ocpp/Cp/2015/10/">` +
        `<s:Header><a:Action>/GetConfigurationResponse</a:Action><a:RelatesTo>m</a:RelatesTo></s:Header>` +
        `<s:Body><o:getConfigurationResponse><o:configurationKey><o:key>k</o:key><o:readonly>${text}</o:readonly>` +
        `</o:configurationKey></o:getConfigurationResponse></s:Body></s:Envelope>`;
      const forms: Record<string, boolean> = { true: true, "1": true, false: false, "0": false };
      const text = fc
        .oneof(
          fc.constantFrom(
            ...Object.keys(forms),
            "constructor",
            "toString",
            "__proto__",
            "hasOwnProperty",
            "TRUE",
            "yes",
          ),
          fc.string(),
        )
        .filter((value) => !/[ \t\r\n]/.test(value));
      const padding = fc.stringMatching(/^[ \t\n]{0,3}$/);
      await assertProperty(
        fc.property(padding, text, padding, (before, value, after) => {
          const escaped = value.replace(/&/g, "&amp;").replace(/</g, "&lt;");
          const read = decodeSoap(dialect, message(before + escaped + after), { role: "csms" });
          if (Object.hasOwn(forms, value)) {
            expect(read).toMatchObject({
              ok: true,
              value: { payload: { configurationKey: [{ readonly: forms[value] }] } },
            });
          } else expect(read.ok).toBe(false);
        }),
        2000,
      );
    },
    PROPERTY_TEST_TIMEOUT,
  );

  it(
    "never throws on a text",
    async () => {
      const valid = encodeSoapRequest(dialect, {
        sender: "station",
        action: "Heartbeat",
        chargeBoxIdentity: "CP1",
        payload: {},
        addressing: { messageId: "m", to: "t" },
      });
      const base = valid.ok ? valid.value : "";
      const edited = fc
        .tuple(
          fc.nat({ max: base.length }),
          fc.nat({ max: 8 }),
          fc.string({ unit: "binary", maxLength: 8 }),
        )
        .map(([at, cut, insert]) => base.slice(0, at) + insert + base.slice(at + cut));
      await assertProperty(
        fc.property(
          fc.oneof(edited, fc.string({ unit: "binary" })),
          fc.constantFrom<Role>("csms", "station"),
          (text, role) => {
            decodeSoap(dialect, text, { role });
          },
        ),
        2000,
      );
    },
    PROPERTY_TEST_TIMEOUT,
  );
});

// The 1.6 dialect without its facets: every decimal of it has fractionDigits.
const unrestricted = {
  ...dialect,
  services: Object.fromEntries(
    Object.entries(dialect.services).map(([role, service]) => [
      role,
      {
        ...service,
        types: Object.fromEntries(
          Object.entries(service.types).map(([type, fields]) => [
            type,
            fields.map((field) => {
              const copy: Record<string, unknown> = { ...field };
              delete copy.fractionDigits;
              return copy;
            }),
          ]),
        ),
      },
    ]),
  ),
} as unknown as typeof dialect;

describe("decimals", () => {
  it("of any magnitude read back as the same number", () => {
    const dialect = unrestricted;
    for (const limit of [
      5e-324, 1e-200, -1.5e-7, 1.2345e-10, 1e21, 1.7976931348623157e308, -2e30, -0,
    ]) {
      const payload = {
        startPeriod: 0,
        limit,
      };
      const written = encodeSoapResponse(dialect, {
        requester: "csms",
        action: "GetCompositeSchedule",
        payload: {
          status: "Accepted",
          chargingSchedule: {
            chargingRateUnit: "W",
            chargingSchedulePeriod: [payload],
            minChargingRate: limit,
          },
        } as never,
        addressing: { relatesTo: "m" },
      });
      expect(written.ok && written.value).not.toMatch(/<o:(?:limit|minChargingRate)>[^<]*e/i);
      const read = decodeSoap(dialect, written.ok ? written.value : "", { role: "csms" });
      expect(read).toMatchObject({
        ok: true,
        value: {
          payload: {
            chargingSchedule: {
              chargingSchedulePeriod: [{ limit: limit + 0 }],
              minChargingRate: limit + 0,
            },
          },
        },
      });
    }
  });
});
