# Security policy

## Supported versions

The SDK (`@open-ocpp-stack/ocpp-ts`), its SOAP package
(`@open-ocpp-stack/ocpp-ts-soap`) and its trace package
(`@open-ocpp-stack/ocpp-ts-trace`) are in alpha. Only the latest `0.0.1-alpha.N`
prerelease gets security fixes, in the next prerelease. Older ones are not patched.

## Report a vulnerability

Do not open a public issue, a pull request or a discussion about it. Send a
[private report](https://github.com/open-ocpp-stack/ocpp-ts/security/advisories/new)
to the maintainers through GitHub
([how it works](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)).
If the form is not available, open an issue that only asks for a private contact,
without any detail of the problem.

Please give:

- the package, its version and the runtime (Node.js, Bun or a browser);
- the OCPP version, the binding (JSON or SOAP) and the role, station or CSMS;
- what an attacker can do, and what they need for it;
- a minimal reproduction, without the credentials, certificates or data of a real
  station.

The maintainers answer in the report, prepare the fix with you there, and publish an
advisory with the fixed version. It names you if you want. This is a small project:
no response time is guaranteed.

## Scope

In scope: the code of these packages, such as

- a peer that gets past the authentication or the TLS checks of a security profile;
- a message that exhausts memory or CPU in spite of the documented limits;
- XML that reaches an external entity, or a callback sent to an address that the
  policy refuses;
- a credential or a payload in an event or an error that is documented without it.

Out of scope, and welcome as a normal issue:

- a weakness of the OCPP specifications themselves, such as security profile 0,
  which has no authentication;
- what the documentation leaves to the application, such as the
  [limits](docs/websocket.md) it configures or the
  [relaxed validation](docs/rpc.md#relaxed-validation) of the test entry points;
- a vulnerability of a development dependency that does not reach the packages: see
  the [triage policy](docs/security-checks.md#triage).
