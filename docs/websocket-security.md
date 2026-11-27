# WebSocket security profiles

This guide covers the security profiles of the WebSocket transport: the `security`
option of `connectWebSocket` (station), the `security` and `authorize` options of
`listenWebSocket` (CSMS), client certificates, what each runtime can do, and what
stays with the host. [ADR 0016](decisions/0016-websocket-transport-and-endpoint-events.md)
records the design of the transport.

Each rule is labelled as in [reference sources](reference-sources.md): a
**normative** rule cites the pinned edition, its section and its requirement
level; an **implementation policy** fills a gap of the text; an
**interpretation** or an **unverified** claim says what is still owed. The
editions are cited as J16, J201 and J21 (OCPP-J 1.6, 2.0.1 and 2.1), SW16 (the OCPP 1.6 Security
Whitepaper), P2-201 and P2-21 (OCPP 2.0.1 and 2.1 Part 2), and E201 and E21
(their errata).

## Profiles

| Profile | Name (SW16 Table 2, P2-201 Table 11)          | Station                                         | Listener                                  |
| ------- | --------------------------------------------- | ----------------------------------------------- | ----------------------------------------- |
| 0       | none                                          | `ws:` or `wss:`, no credentials                 | no check; `authorize` optional            |
| 1       | Unsecured Transport with Basic Authentication | Basic header, `ws:` or `wss:`                   | Basic header, then `authorize`            |
| 2       | TLS with Basic Authentication                 | Basic header over `wss:`, server verified       | TLS connection, Basic header, `authorize` |
| 3       | TLS with Client Side Certificates             | client certificate over `wss:`, no Basic header | verified client certificate, `authorize`  |

Per edition:

- **1.6.** J16 alone has no profiles: "a Central System SHOULD NOT listen for
  incoming unencrypted OCPP-J connections from the internet" (J16 §6). The
  profiles come from SW16, whose `SecurityProfile` key defaults to 0 "when no
  security profile is yet configured" (SW16 §7.6).
- **2.0.1 and 2.1.** Using OCPP without security "is NOT considered a valid
  OCPP 2.0.1 implementation" (P2-201 §1.3). Profile 0 is for fixtures and lab
  set-ups.
- **All editions.** "The Charge Point and Central System SHALL only use one
  security profile at a time" (SW16 A00.FR.001); a peer connecting with another
  profile is rejected: "The CSMS SHALL terminate the connection" (P2-201 and
  P2-21 A00.FR.002; SW16 A00.FR.002 "SHALL reject the connection"). One
  listener has one profile: "there is only one security profile in use per
  port" (SW16 and P2-201 A00.FR.006).
- Profile 1 "SHOULD only be used in trusted networks" (SW16, P2-201 and P2-21
  A00.FR.201).
- **Downgrade.** A station "SHALL only allow to downgrade from profile 3 to
  profile 2" and only when `AllowSecurityProfileDowngrade` is true (SW16 and
  P2-201 A00.FR.005). The SDK never lowers a configured profile by itself
  (implementation policy): a configuration that would is refused, and nothing
  falls back to a lower profile. Changing the profile, and the fallback of SW16
  A05.FR.08, are the application's.

## Station: the `security` option

`connectWebSocket(station, { url, identity, client, security })` takes one of:

```ts
{ profile: 0 } // the default
{ profile: 1, password }
{ profile: 2, password, tls?: { ca?, servername? } }
{ profile: 3, tls: { ca?, servername?, cert, key } }
```

`password`, `ca`, `cert` and `key` are a value or a provider, a function giving
a string or a promise of one. A provider is called once per connection
attempt, within `handshakeTimeoutMs`, before the handshake; nothing it gives is
kept on any object the SDK returns.

### Passwords per edition

- **1.6.** The password is the `AuthorizationKey`, as 32 to 40 hexadecimal
  digits: "Minimal 16-bytes long, [...] Hexadecimal represented (20 bytes
  maximum, represented as a string of up to 40 hexadecimal digits)" (SW16
  A00.FR.205 / A00.FR.304). The Basic header carries the **raw bytes** of the
  key, not its hexadecimal text. This is an **interpretation** of the example
  of J16 §6.2.2, whose header decodes to `AL1000:` followed by the octets
  `00 01 … 07 ff …`; the text does not state it.
- **2.0.1 and 2.1.** The password is the `BasicAuthPassword`: "The password
  SHALL be sent as a UTF-8 encoded string" (P2-201 A00.FR.205 / A00.FR.304), of
  the passwordString characters `a-z A-Z 0-9 * - _ = : + | @ .` (P2-201 §2.1.4),
  "minimum 16 and a maximum as defined by the maxLimit of configuration variable
  BasicAuthPassword, which must be at least 40 characters and at most 64". The
  SDK accepts 16 to 64 characters, the largest a CSMS may configure
  (implementation policy).
- The username is the identity (SW16, P2-201 A00.FR.204 / A00.FR.303). From
  2.0.1, "the Charging Station identity may not contain the character ':'"; the
  SDK refuses it for 1.6 too, as the header could not be split (implementation
  policy).
- **Mixed offers.** A station that offers 1.6 and 2.0.1 or 2.1 at profile 1 or 2
  is refused: the header is sent before the server selects a version, and the
  two editions encode the password differently (P2-201 §1.3.2, Table 13 row 7).
  Connect once per edition instead.

### Configuration errors

A configuration the SDK refuses is a `{ kind: "configuration", reason }`
failure, before any I/O, never a fallback. It carries no secret.

| `reason`                    | When                                                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unsupported-profile`       | `security` is not a profile from 0 to 3                                                                                                                            |
| `unexpected-password`       | a password at profile 0 or 3                                                                                                                                       |
| `missing-password`          | no password at profile 1 or 2                                                                                                                                      |
| `insecure-scheme`           | profile 2 or 3 over `ws:`                                                                                                                                          |
| `url-userinfo`              | the URL holds a username or a password: credentials go through `security` alone                                                                                    |
| `mixed-password-encodings`  | 1.6 offered with 2.0.1 or 2.1 at profile 1 or 2                                                                                                                    |
| `identity-colon`            | an identity holding `:` at profile 1 or 2                                                                                                                          |
| `malformed-password`        | a password that is not one of the edition offered, or a provider giving no string                                                                                  |
| `unavailable-password`      | the password provider threw or rejected: nothing of its error is kept                                                                                              |
| `headers-unsupported`       | the client adapter cannot send the `Authorization` header                                                                                                          |
| `unexpected-tls`            | `tls` at profile 0 or 1, even over `wss:`, or a client certificate at profile 2                                                                                    |
| `missing-certificate`       | profile 3 without `cert` or `key`                                                                                                                                  |
| `malformed-tls`             | `tls` that is not an object of PEM strings or providers, or a provider giving none                                                                                 |
| `unavailable-tls`           | a TLS provider threw or rejected: nothing of its error is kept                                                                                                     |
| `tls-unsupported`           | the client adapter cannot honour the TLS material given                                                                                                            |
| `tls-verification-disabled` | profile 2 or 3 while `NODE_TLS_REJECT_UNAUTHORIZED` is `0`, over an adapter that cannot force the check of the server certificate (the global `WebSocket` of Node) |

## Listener: `security` and `authorize`

`listenWebSocket(csms, { server, security, authorize })` has profile 0 by
default. From profile 1, `authorize(request)` is required; at profile 0 it is
optional. It gets the identity, the version and subprotocol negotiated, the
decoded Basic credentials (the password as bytes, since a 1.6 key is not
UTF-8), `secure`, the summary of the client certificate and the remote
address, never the `Authorization` header. Anything but `{ ok: true }`
refuses, and so does a throw or a rejection, of which nothing is kept.
Comparing the password is `authorize`'s part: the CSMS "SHALL validate that
Charging Station identity and the Basic Authentication password match" (P2-201
A00.FR.207 / A00.FR.324; SW16 alike).

Each request is checked in this order. Every refusal is told as a
`handshake-rejected` endpoint event, and opens no session.

| Step | Check                                                       | Refusal                                  | Label                                                                           |
| ---- | ----------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------- |
| 1    | limits of the listener                                      | 503, `limit`                             | implementation policy                                                           |
| 2    | profile 2 or 3: the connection is TLS (`secure`)            | aborted, no answer, `tls`/`protocol`     | normative, SHALL terminate (A00.FR.002); no status in any edition               |
| 3    | profile 3: a client certificate the TLS layer verified      | aborted, no answer, `tls`/`certificate`  | normative, SHALL terminate (P2-201 and SW16 A00.FR.407)                         |
| 4    | a subprotocol offered by both                               | handshake without one, then close 1002   | normative to complete and close (J16 §3.2, J201 §3.2, J21 §3.3); 1002 is policy |
| 5    | a well-formed identity, for the negotiated version          | 404                                      | policy, after the 404 SHOULD of J16 §3.2, J201 §3.2, J21 §3.3                   |
| 6    | profile 1 or 2: a well-formed Basic header for the identity | 401, `auth-refused`                      | validation normative (A00.FR.207); 401 is policy                                |
| 7    | `authorize`                                                 | 401, `auth-refused`                      | 401 is policy                                                                   |
| 8    | a second connection of the identity                         | `replace` (default) or 409 with `refuse` | implementation policy                                                           |

Steps 2 and 3 come before the subprotocol and the identity: the connection is
dropped without any HTTP answer, and its `handshake-rejected` event carries no
identity. Only `secure: true` and `verified: true` count, so an adapter that
leaves either out, or writes it as `undefined`, is refused.

**401.** No normative text names a status for a refused authentication: 401
appears only in the sequence diagrams ("HTTP/401 Authorization Required", SW16
Fig. 1, P2-201 and P2-21 Fig. 2). The SDK answers 401 to every refusal of
steps 6 and 7: a wrong password and an identity the application does not know
look alike, and a refused peer cannot learn which identities are connected
(implementation policy). Step 5 refuses only an identity that is malformed for
the version. This departs from the editions, where a CSMS that "does not
recognize the charge point identifier in the URL path [...] SHOULD send an HTTP
response with status 404" (J16 §3.2, J201 §3.2; J21 §3.3): `authorize` can only
accept or refuse, so an identity it does not know gets 401.
The 401 answer carries `WWW-Authenticate: Basic realm="OCPP"`: HTTP's rule,
not OCPP's, since a 401 "MUST send a WWW-Authenticate header field" (RFC 7235
§3.1), and Basic requires a realm (RFC 7617 §2). It has no `charset`
parameter, since a 1.6 key is not UTF-8. The other refusals carry none.

**Duplicates after `authorize`.** A second connection of an identity is
considered only once `authorize` accepted it: an unauthorized peer never
reaches, nor closes, the live connection. With `replace`, the predecessor ends
before the new session opens. **At profile 0 with `replace`, any peer that
knows an identity can take its connection over**: use a profile, or
`duplicates: "refuse"`.

## Certificates

### The client certificate (profile 3)

`authorize` gets `peerCertificate`, frozen: `subjectCN`, `subjectO`,
`subjectAltNames`, `issuerCN`, `serialNumber`, `fingerprint256`, `validFrom`,
`validTo` and `verified`. It never holds the certificate bytes, its public key
nor the error of its verification. At profile 3 it is always there with
`verified: true`; the SDK checks nothing else of it.

- **CN is the serial number, not the identity.** "The CSMS SHALL verify that
  the certificate belongs to this Charging Station by checking that the CN
  (commonName) RDN in the subject field of the certificate contains the unique
  serial number of the Charging Station" (P2-201 A00.FR.405; SW16 A00.FR.405).
  The SDK cannot know the serial number: `authorize` compares `subjectCN` with
  the serial number the application holds for `identity`.
- **O is the operator.** The CSMS "SHALL verify [...] that the O
  (organizationName) RDN in the subject field of the certificate contains the
  CPO name" (SW16 A00.FR.404; "CSO" in P2-201 A00.FR.404): `authorize` checks
  `subjectO`.
- **Expired certificates are refused.** The TLS layer does not verify an
  expired certificate, so the profile 3 check refuses it, as it refuses one of
  another CA. **Unverified** by a test: the tests cover a certificate of another
  CA, not an expired one. The option of
  accepting it in a pending BootNotification ("CSMS MAY accept", P2-201
  A00.FR.429, SW16 A00.FR.430) is not offered.
- Revocation is the host's TLS configuration (CRLs given to the HTTPS server);
  the SDK does not check it.

### The server certificate (profiles 2 and 3)

The station always verifies the server certificate: "The Charging Station
SHALL verify the certification path" (SW16 A00.FR.307, P2-201 A00.FR.308, as
amended by E201 and E21 §2.3). There is no option to turn that off. `tls.ca`
replaces the default trust store of the runtime; `tls.servername` replaces the
host name of the URL for SNI and for the host name check.

- **CN against SAN.** OCPP wants the CN to match the FQDN: "The Charging
  Station SHALL verify that the commonName matches the CSMS's FQDN" (P2-201
  A00.FR.309; SW16 A00.FR.308), and says a SAN dNSName "SHOULD NOT be used"
  (A00.FR.511 note), except for a CSMS with several network paths. The runtime
  checks the host name as RFC 2818 does: against the SAN entries, and against
  the CN only when there is no SAN. The SDK leaves that check to the runtime
  and does not compare the CN itself: a CSMS certificate meant for OCPP should
  carry its FQDN in the CN, and the station passes the runtime's check, not
  the OCPP one.
- **Wildcards.** The OCPP-compliant default "is that a Charge Point rejects a
  connection from a Central System that presents a wildcard certificate" (SW16
  §7.7 `AllowCentralSystemTLSWildcards`; `AllowCSMSTLSWildcards` in 2.0.1 and
  2.1). The SDK does not refuse wildcards itself. **Unverified:** whether the
  host name check of each runtime accepts a wildcard name was not tested.
- A TLS failure is a `{ kind: "tls", reason }` failure with `wsClient`:
  `certificate`, `identity-mismatch` or `protocol`.

### TLS version

"The Charging Station and CSMS SHALL only use TLS v1.2 or above" (P2-201
A00.FR.313 / A00.FR.416; SW16 A00.FR.312 / A00.FR.416).

- **Station.** `wsClient` pins `minVersion: "TLSv1.2"`; a server offering TLS 1.1
  at most fails with `tls`/`protocol`.
- **Server.** TLS is the HTTPS server of the host: its `minVersion` option. Node
  defaults to TLS 1.2 (`tls.DEFAULT_MIN_VERSION`, checked by a test on Node
  26.13.1); a host that lowers it breaks A00.FR.313.
- The security events of the station (`InvalidTLSVersion`,
  `InvalidCsmsCertificate`, SW16 A00.FR.309 and A00.FR.315, P2-201 A00.FR.310
  and A00.FR.316) are the application's, from the `tls` failure.

## Runtime capabilities

| Client                           | `Authorization` header | Client TLS (`ca`, `cert`, `key`, `servername`) | TLS failures                     |
| -------------------------------- | ---------------------- | ---------------------------------------------- | -------------------------------- |
| browser `WebSocket`              | no (not probed)        | no (not probed)                                | —                                |
| Node global `WebSocket` (undici) | yes                    | no: profile 3 and `tls` need `wsClient`        | —                                |
| Bun global `WebSocket`           | yes                    | yes                                            | `network`: the event has no code |
| `wsClient` (the `ws` package)    | yes                    | yes                                            | `tls` with its reason            |

A profile the adapter cannot honour is refused with `headers-unsupported` or
`tls-unsupported` before any I/O: dropping the material would widen trust.
`wsClient` and the Bun global `WebSocket` always verify the server
certificate, whatever `NODE_TLS_REJECT_UNAUTHORIZED` says; the Node global
`WebSocket` cannot be told to, so profiles 2 and 3 over it are refused with
`tls-verification-disabled` while the variable is `0` (SW16 A00.FR.307,
P2-201 A00.FR.308). The probes of the global `WebSocket` were run on Node 26.13.1 and Bun 1.4.5
(see `global-client.ts`).

On the server side, this pull request covers the `ws` server adapter over a
`node:https` server on Node, which tells `secure` and the client certificate.
Under Bun 1.4.5 the same server gives no peer certificate: with
`requestCert: true`, `getPeerCertificate()` returns no field for a client that
presented a CA-signed certificate, so profile 3 refuses every station with
`tls`/`certificate`, failing closed rather than accepting a certificate the SDK
cannot see (probed 2026-11-27). Profiles 0 to 2 work there. `Bun.serve` is not
covered by this pull request.

## What the host does

- **TLS policy.** The certificates, trust anchors, minimum version, cipher
  suites (SW16 A00.FR.317, P2-201 A00.FR.318) and revocation of the server are
  options of the HTTPS server the host creates. Profile 3 needs
  `requestCert: true`; the SDK refuses a certificate the TLS layer did not
  verify, whether or not `rejectUnauthorized` let the connection through.
- **CN against serial number.** `authorize` maps the identity to its serial
  number and compares it with `subjectCN`, and checks `subjectO`.
- **Reverse proxies.** `secure` is whether the socket of the request is a TLS
  socket. A proxy that terminates TLS in front of the listener makes `secure`
  false: profiles 2 and 3 then refuse every connection, and a client
  certificate never reaches the SDK. The SDK does not trust `X-Forwarded-*`
  headers, which any peer can send. Terminate TLS in the Node process (TLS
  passthrough at the proxy), or give `listenWebSocket` a server adapter of your
  own whose `secure` and `peerCertificate` come from a channel the proxy alone
  can write, such as a mutually authenticated link to it.
- **Secrets.** Passwords and keys are values or providers given to the SDK.
  They never appear in events, failures, `cause` chains, or the JSON, `String`
  or `util.inspect` of any object the SDK returns: a
  [redaction test](../packages/sdk/test/websocket-redaction.test.ts) checks it
  over every profile.

## Tests

- Station: [Basic header and configuration](../packages/sdk/test/websocket-security.test.ts),
  [TLS with `wsClient`](../packages/sdk/test/websocket-tls.test.ts).
- Listener: [checks and `authorize`](../packages/sdk/test/websocket-authorize.test.ts),
  [refusals over the loopback](../packages/sdk/test/websocket-authorize-loopback.test.ts),
  [profiles 2 and 3 over TLS](../packages/sdk/test/websocket-tls-listen.test.ts),
  [client certificate summary](../packages/sdk/test/websocket-peer-certificate.test.ts).
- [Redaction](../packages/sdk/test/websocket-redaction.test.ts).
