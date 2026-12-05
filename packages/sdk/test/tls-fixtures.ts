// Test certificates for the TLS tests of the WebSocket transport (#26),
// generated at setup with the `openssl` command line into a temporary
// directory that is removed before `tlsFixtures` returns: no private key is
// ever committed. The flags and the configuration file are those that
// OpenSSL 3 (CI's ubuntu runner), OpenSSL 4 and LibreSSL all take; nothing
// is read from the system `openssl.cnf`. A failure to generate throws, so
// the tests that need the certificates fail: they never skip.
//
// Keys are 2048-bit RSA, the least SW16 / P2-201 A00.FR.502 allow.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A certificate and its private key, as PEM. */
interface KeyPair {
  readonly cert: string;
  readonly key: string;
}

/** Every certificate the TLS tests need, as PEM. */
export interface TlsFixtures {
  /** The CA the tests trust. */
  readonly ca: string;
  /** Another CA, which the tests do not trust. */
  readonly otherCa: string;
  /** A server certificate for `localhost` and `127.0.0.1`, signed by `ca`. */
  readonly server: KeyPair;
  /** A server certificate for `localhost` and `127.0.0.1`, signed by `otherCa`. */
  readonly serverOfOtherCa: KeyPair;
  /** A server certificate for `csms.invalid` alone, signed by `ca`. */
  readonly serverOfOtherName: KeyPair;
  /** A client certificate whose CN is {@link CLIENT_SERIAL}, signed by `ca`. */
  readonly client: KeyPair;
  /**
   * Another client certificate of the same station, signed by `ca`, with its
   * own key: its CN is {@link CLIENT_SERIAL} too, as profile 3 binds the CN
   * to the serial number of the station; its serial number and fingerprint
   * tell it from `client`.
   */
  readonly renewedClient: KeyPair;
  /** A client certificate whose CN is {@link CLIENT_SERIAL}, signed by `otherCa`. */
  readonly clientOfOtherCa: KeyPair;
  /**
   * A client certificate whose CN is {@link CLIENT_SERIAL}, signed by `ca`,
   * whose validity window has ended: its notBefore is two days and its
   * notAfter one day before the fixtures are built. It is expired whatever
   * the validity of the CA that signed it, which starts when the fixtures
   * are built, so no instant ever made it acceptable.
   */
  readonly expiredClient: KeyPair;
}

/** The serial number a charging station puts in the CN of its certificate (A00.FR.511). */
export const CLIENT_SERIAL = "SN-0001-TEST";

// The subject comes from the file, not from `-subj`, which LibreSSL 3.3
// ignores when `prompt = no`.
const config = (commonName: string): string => `
[req]
distinguished_name = dn
prompt = no
[dn]
CN = ${commonName}
[ca]
basicConstraints = critical, CA:TRUE
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
[server]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:localhost, IP:127.0.0.1
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
[other_name]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:csms.invalid
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
[client]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = clientAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
[backdating_ca]
database = index.txt
new_certs_dir = .
certificate = ca.pem
private_key = ca.key
serial = serial.txt
default_md = sha256
policy = any_subject
unique_subject = no
[any_subject]
commonName = supplied
`;

/** `date` as the UTCTime of `openssl ca -startdate`, `YYMMDDHHMMSSZ`. */
const utcTime = (date: Date): string => `${date.toISOString().slice(2, 19).replace(/[-T:]/g, "")}Z`;

let generated: TlsFixtures | undefined;

/** The certificates, generated once per test file. */
export function tlsFixtures(): TlsFixtures {
  generated ??= generate();
  return generated;
}

function generate(): TlsFixtures {
  const directory = mkdtempSync(join(tmpdir(), "ocpp-ts-tls-"));
  try {
    const path = (name: string): string => join(directory, name);
    const openssl = (...args: string[]): void => {
      execFileSync("openssl", args, { cwd: directory, stdio: ["ignore", "ignore", "pipe"] });
    };
    const ca = (name: string): void => {
      writeFileSync(path("openssl.cnf"), config(`ocpp-ts test ${name}`));
      openssl(
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-sha256",
        "-days",
        "2",
        "-config",
        "openssl.cnf",
        "-extensions",
        "ca",
        "-keyout",
        `${name}.key`,
        "-out",
        `${name}.pem`,
      );
    };
    const keyPair = (name: string): KeyPair => ({
      cert: readFileSync(path(`${name}.pem`), "utf8"),
      key: readFileSync(path(`${name}.key`), "utf8"),
    });
    const request = (name: string, commonName: string): void => {
      writeFileSync(path("openssl.cnf"), config(commonName));
      openssl(
        "req",
        "-new",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-sha256",
        "-config",
        "openssl.cnf",
        "-keyout",
        `${name}.key`,
        "-out",
        `${name}.csr`,
      );
    };
    let serial = 0;
    const leaf = (
      name: string,
      issuer: string,
      commonName: string,
      extensions: string,
    ): KeyPair => {
      request(name, commonName);
      serial += 1;
      openssl(
        "x509",
        "-req",
        "-sha256",
        "-days",
        "2",
        "-in",
        `${name}.csr`,
        "-CA",
        `${issuer}.pem`,
        "-CAkey",
        `${issuer}.key`,
        "-set_serial",
        String(serial),
        "-extfile",
        "openssl.cnf",
        "-extensions",
        extensions,
        "-out",
        `${name}.pem`,
      );
      return keyPair(name);
    };
    // A client certificate of `ca` whose validity ended a day ago. `x509 -req`
    // takes no start date before OpenSSL 3.4 (`-not_before`) and refuses a
    // negative `-days`, so it is signed with `openssl ca`, whose `-startdate`
    // and `-enddate` every OpenSSL and LibreSSL take.
    const expiredClient = (name: string): KeyPair => {
      request(name, CLIENT_SERIAL);
      serial += 1;
      writeFileSync(path("index.txt"), "");
      writeFileSync(path("serial.txt"), `${serial.toString(16).padStart(2, "0")}\n`);
      const day = 24 * 60 * 60 * 1000;
      openssl(
        "ca",
        "-batch",
        "-notext",
        "-config",
        "openssl.cnf",
        "-name",
        "backdating_ca",
        "-extensions",
        "client",
        "-startdate",
        utcTime(new Date(Date.now() - 2 * day)),
        "-enddate",
        utcTime(new Date(Date.now() - day)),
        "-in",
        `${name}.csr`,
        "-out",
        `${name}.pem`,
      );
      return keyPair(name);
    };
    ca("ca");
    ca("other-ca");
    return {
      ca: readFileSync(path("ca.pem"), "utf8"),
      otherCa: readFileSync(path("other-ca.pem"), "utf8"),
      server: leaf("server", "ca", "localhost", "server"),
      serverOfOtherCa: leaf("server-other-ca", "other-ca", "localhost", "server"),
      serverOfOtherName: leaf("server-other-name", "ca", "csms.invalid", "other_name"),
      client: leaf("client", "ca", CLIENT_SERIAL, "client"),
      clientOfOtherCa: leaf("client-other-ca", "other-ca", CLIENT_SERIAL, "client"),
      // Last: the serial numbers of the others stay as they were.
      renewedClient: leaf("renewed-client", "ca", CLIENT_SERIAL, "client"),
      expiredClient: expiredClient("expired-client"),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
