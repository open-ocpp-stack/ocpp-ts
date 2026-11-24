// The generated payloads go into the frames of `encodeFrame` as they are, without
// a spread: type aliases, unlike interfaces, have an implicit index signature
// (ADR 0003). `null` payloads and error details are in wire-codec.types.ts.
import { encodeFrame } from "../src/index.js";
import type { EncodeResult } from "../src/index.js";
import type * as v12 from "../src/model/v12.js";
import type * as v15 from "../src/model/v15.js";
import type * as v16 from "../src/model/v16.js";
import type * as v201 from "../src/model/v201.js";
import type * as v21 from "../src/model/v21.js";
import type { Payload } from "../src/wire/index.js";

type Expect<T extends true> = T;
type IsPayload<T> = [T] extends [Payload] ? true : false;

// Every payload of every action.
export type EveryPayload = [
  Expect<IsPayload<v12.CallRequests[keyof v12.CallRequests]>>,
  Expect<IsPayload<v12.CallResponses[keyof v12.CallResponses]>>,
  Expect<IsPayload<v15.CallRequests[keyof v15.CallRequests]>>,
  Expect<IsPayload<v15.CallResponses[keyof v15.CallResponses]>>,
  Expect<IsPayload<v16.CallRequests[keyof v16.CallRequests]>>,
  Expect<IsPayload<v16.CallResponses[keyof v16.CallResponses]>>,
  Expect<IsPayload<v201.CallRequests[keyof v201.CallRequests]>>,
  Expect<IsPayload<v201.CallResponses[keyof v201.CallResponses]>>,
  Expect<IsPayload<v21.CallRequests[keyof v21.CallRequests]>>,
  Expect<IsPayload<v21.CallResponses[keyof v21.CallResponses]>>,
  Expect<IsPayload<v21.SendPayloads[keyof v21.SendPayloads]>>,
];

declare const request12: v12.AuthorizeRequest;
declare const response12: v12.AuthorizeResponse;
declare const request15: v15.AuthorizeRequest;
declare const response15: v15.AuthorizeResponse;
declare const request16: v16.AuthorizeRequest;
declare const response16: v16.AuthorizeResponse;
declare const request201: v201.AuthorizeRequest;
declare const response201: v201.AuthorizeResponse;
declare const request21: v21.AuthorizeRequest;
declare const response21: v21.AuthorizeResponse;
declare const stream21: v21.NotifyPeriodicEventStream;

export function encodesGeneratedPayloads(): EncodeResult[] {
  return [
    encodeFrame([2, "1", "Authorize", request12], { version: "1.2" }),
    encodeFrame([3, "1", response12], { version: "1.2" }),
    encodeFrame([2, "1", "Authorize", request15], { version: "1.5" }),
    encodeFrame([3, "1", response15], { version: "1.5" }),
    encodeFrame([2, "1", "Authorize", request16], { version: "1.6" }),
    encodeFrame([3, "1", response16], { version: "1.6" }),
    encodeFrame([2, "1", "Authorize", request201], { version: "2.0.1" }),
    encodeFrame([3, "1", response201], { version: "2.0.1" }),
    encodeFrame([2, "1", "Authorize", request21], { version: "2.1" }),
    encodeFrame([3, "1", response21], { version: "2.1" }),
    encodeFrame([6, "1", "NotifyPeriodicEventStream", stream21], { version: "2.1" }),
  ];
}

interface ApplicationResponse {
  readonly status: string;
}
declare const application: ApplicationResponse;

export function refusesOtherPayloads() {
  // CALL
  // @ts-expect-error An array is not a JSON object.
  encodeFrame([2, "1", "Authorize", [response16]], { version: "1.6" });
  // @ts-expect-error A function is not a JSON object.
  encodeFrame([2, "1", "Authorize", () => response16], { version: "1.6" });
  // @ts-expect-error A Date is not a plain object.
  encodeFrame([2, "1", "Authorize", new Date()], { version: "1.6" });
  // @ts-expect-error A Map is not a plain object.
  encodeFrame([2, "1", "Authorize", new Map<string, unknown>()], { version: "1.6" });
  // @ts-expect-error A string is not a JSON object.
  encodeFrame([2, "1", "Authorize", "Accepted"], { version: "1.6" });
  // @ts-expect-error A number is not a JSON object.
  encodeFrame([2, "1", "Authorize", 1], { version: "1.6" });
  // @ts-expect-error A boolean is not a JSON object.
  encodeFrame([2, "1", "Authorize", true], { version: "1.6" });
  // @ts-expect-error An interface has no implicit index signature: it needs a spread (ADR 0003).
  encodeFrame([2, "1", "Authorize", application], { version: "1.6" });
  // CALLRESULT
  // @ts-expect-error An array is not a JSON object.
  encodeFrame([3, "1", [response16]], { version: "2.0.1" });
  // @ts-expect-error A function is not a JSON object.
  encodeFrame([3, "1", () => response16], { version: "2.0.1" });
  // @ts-expect-error A Date is not a plain object.
  encodeFrame([3, "1", new Date()], { version: "2.0.1" });
  // @ts-expect-error A Map is not a plain object.
  encodeFrame([3, "1", new Map<string, unknown>()], { version: "2.0.1" });
  // @ts-expect-error A string is not a JSON object.
  encodeFrame([3, "1", "Accepted"], { version: "2.0.1" });
  // @ts-expect-error A number is not a JSON object.
  encodeFrame([3, "1", 1], { version: "2.0.1" });
  // @ts-expect-error A boolean is not a JSON object.
  encodeFrame([3, "1", true], { version: "2.0.1" });
  // @ts-expect-error An interface has no implicit index signature: it needs a spread (ADR 0003).
  encodeFrame([3, "1", application], { version: "2.0.1" });
  // SEND
  // @ts-expect-error An array is not a JSON object.
  encodeFrame([6, "1", "NotifyPeriodicEventStream", [response16]], { version: "2.1" });
  // @ts-expect-error A function is not a JSON object.
  encodeFrame([6, "1", "NotifyPeriodicEventStream", () => response16], { version: "2.1" });
  // @ts-expect-error A Date is not a plain object.
  encodeFrame([6, "1", "NotifyPeriodicEventStream", new Date()], { version: "2.1" });
  // @ts-expect-error A Map is not a plain object.
  encodeFrame([6, "1", "NotifyPeriodicEventStream", new Map<string, unknown>()], {
    version: "2.1",
  });
  // @ts-expect-error A string is not a JSON object.
  encodeFrame([6, "1", "NotifyPeriodicEventStream", "Accepted"], { version: "2.1" });
  // @ts-expect-error A number is not a JSON object.
  encodeFrame([6, "1", "NotifyPeriodicEventStream", 1], { version: "2.1" });
  // @ts-expect-error A boolean is not a JSON object.
  encodeFrame([6, "1", "NotifyPeriodicEventStream", true], { version: "2.1" });
  // @ts-expect-error An interface has no implicit index signature: it needs a spread (ADR 0003).
  encodeFrame([6, "1", "NotifyPeriodicEventStream", application], { version: "2.1" });
  return encodeFrame([3, "1", { ...application }], { version: "2.1" });
}
