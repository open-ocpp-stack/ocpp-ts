import type { AuthorizeResponse } from "../../src/model/v15.js";
import { createValidator } from "../../src/validation/index.js";
import { schemas } from "../../src/validation/v15.js";
import { decodeFrame, encodeFrame } from "../../src/wire/index.js";

const version = "1.5";
const validator = createValidator({ version, schemas });

const received = decodeFrame('[2,"19223201","Authorize",{"idTag":"TAG-1"}]', { version });
if (received.ok && received.frame[0] === 2) {
  const [, messageId, , payload] = received.frame;
  const request = validator.safeParse("Authorize", "request", payload);
  if (request.ok) {
    // TAG-1
    console.log(request.value.idTag);

    const response: AuthorizeResponse = { idTagInfo: { status: "Accepted" } };
    const sent = encodeFrame([3, messageId, { ...response }], { version });
    // [3,"19223201",{"idTagInfo":{"status":"Accepted"}}]
    console.log(sent.ok ? sent.raw : sent.message);
  }
}
