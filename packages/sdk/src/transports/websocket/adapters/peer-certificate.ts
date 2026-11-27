// The summary of the client certificate on the TLS socket of a request (#26),
// read structurally: the SDK imports nothing from `node:*`. Node's
// `TLSSocket.getPeerCertificate()` answers `{}` when the peer presented no
// certificate, so a certificate counts as presented only with a fingerprint;
// `authorized` is `true` only when the TLS layer verified it against its CA.
import type { PeerCertificate } from "../core/socket.js";

/** The part of a Node `TLSSocket` the summary reads. */
export interface PeerCertificateSource {
  readonly getPeerCertificate?: unknown;
  readonly authorized?: unknown;
}

type Fields = Readonly<Record<string, unknown>>;

const fields = (value: unknown): Fields | undefined =>
  typeof value === "object" && value !== null ? (value as Fields) : undefined;

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/** An ISO 8601 date, from the `valid_from` / `valid_to` text of the runtime. */
function date(value: unknown): string | undefined {
  const given = text(value);
  if (given === undefined) return undefined;
  const time = Date.parse(given);
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}

/**
 * The entries of a `subjectaltname`, split on the commas outside the double
 * quotes Node puts around a value that holds one.
 */
function altNames(value: unknown): readonly string[] {
  const given = text(value);
  if (given === undefined) return [];
  const names: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < given.length; index += 1) {
    const char = given.charAt(index);
    if (char === "\\" && quoted) {
      current += char + given.charAt(index + 1);
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
      current += char;
    } else if (char === "," && !quoted) {
      names.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  names.push(current.trim());
  return names.filter((name) => name !== "");
}

/** The certificate the peer of `socket` presented, or `undefined` when none. */
export function peerCertificateOf(socket: PeerCertificateSource): PeerCertificate | undefined {
  let certificate: Fields | undefined;
  try {
    const get = socket.getPeerCertificate;
    certificate = typeof get === "function" ? fields(get.call(socket)) : undefined;
  } catch {
    return undefined;
  }
  const fingerprint256 = text(certificate?.["fingerprint256"]);
  if (certificate === undefined || fingerprint256 === undefined) return undefined;
  const subject = fields(certificate["subject"]);
  const issuer = fields(certificate["issuer"]);
  const optional: Record<string, string | undefined> = {
    subjectCN: text(subject?.["CN"]),
    subjectO: text(subject?.["O"]),
    issuerCN: text(issuer?.["CN"]),
    serialNumber: text(certificate["serialNumber"]),
    validFrom: date(certificate["valid_from"]),
    validTo: date(certificate["valid_to"]),
  };
  const summary: PeerCertificate = {
    ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value !== undefined)),
    subjectAltNames: Object.freeze(altNames(certificate["subjectaltname"])),
    fingerprint256,
    verified: socket.authorized === true,
  };
  return Object.freeze(summary);
}
