// The HTTP Basic `Authorization` header of the security profiles 1 and 2:
// "Basic <Base64 encoded(<ChargePointId>:<AuthorizationKey>)>" (SW16 §2.3,
// Table 4 row 7). Built from bytes, never from a JS string: the 1.6 key is raw
// bytes (interpretation of the J16 §6.2.2 example, whose header decodes to
// `AL1000:` then the raw octets `00 01 … ff`), which a string holding `\xFF`
// would turn into two UTF-8 bytes. Uses only `btoa`, `atob`, `TextEncoder`
// and `TextDecoder`, which every runtime has: no runtime is imported.

/**
 * The `WWW-Authenticate` value of a 401, the same from every server adapter.
 * HTTP's rule, not OCPP's: "The server generating a 401 response MUST send a
 * WWW-Authenticate header field (Section 11.6.1) containing at least one
 * challenge applicable to the target resource" (RFC 9110 §15.5.2), and in a
 * Basic challenge "The authentication parameter 'realm' is REQUIRED" (RFC 7617
 * §2). No charset parameter: a 1.6 AuthorizationKey need not be UTF-8.
 */
export const BASIC_CHALLENGE = 'Basic realm="OCPP"';

const COLON = 0x3a;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** The binary string of `bytes`, one character per byte, as `btoa` takes it. */
function binary(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

/**
 * The value of an `Authorization` header: `Basic base64(utf8(username) ++ ':'
 * ++ password)`, with `password` as raw bytes.
 */
export function encodeBasicAuthorization(username: string, password: Uint8Array): string {
  const user = new TextEncoder().encode(username);
  const bytes = new Uint8Array(user.length + 1 + password.length);
  bytes.set(user);
  bytes[user.length] = COLON;
  bytes.set(password, user.length + 1);
  return `Basic ${btoa(binary(bytes))}`;
}

/** The credentials of a Basic `Authorization` header: the password stays bytes. */
export interface BasicCredentials {
  readonly username: string;
  readonly password: Uint8Array;
}

/**
 * The credentials of the value of an `Authorization` header, split at the
 * first colon, as the password may hold 0x3A. `undefined` when it is not
 * Basic, not base64, has no colon, or a username that is not UTF-8.
 */
export function decodeBasicAuthorization(header: string): BasicCredentials | undefined {
  const match = /^basic +(\S+)$/i.exec(header.trim());
  const encoded = match?.[1];
  if (encoded === undefined || encoded.length % 4 !== 0 || !BASE64.test(encoded)) return undefined;
  const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  const colon = bytes.indexOf(COLON);
  if (colon === -1) return undefined;
  let username: string;
  try {
    username = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, colon));
  } catch {
    return undefined;
  }
  return { username, password: bytes.slice(colon + 1) };
}
