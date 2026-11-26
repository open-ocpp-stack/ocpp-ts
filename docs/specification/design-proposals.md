# SDK design proposals

The names, types and signatures here are candidates for design review. The
[specification](README.md) and [ADRs](../decisions/README.md) identify the
accepted constraints and implemented behavior. The examples are illustrative
TypeScript and refer to proposed functions.

## Vendor extension codecs

[Validation extensions](../validation.md#extensions) already provide immutable
per-validator schema registries via ADR 0006. The proposal layers a typed
codec and endpoint configuration over this mechanism. [#56](https://github.com/open-ocpp-stack/ocpp-ts/issues/56)
added [opt-in JSON decoding](../validation.md#json-in-the-data-of-ocpp-16) of 1.6
DataTransfer strings, and
[#107](https://github.com/open-ocpp-stack/ocpp-ts/issues/107) added the 1.2 type guard.

- Standard extension carriers include DataTransfer in versions that define it,
  and CustomData and Device Model components/variables in 2.x. Preserve their
  standard fields, locations and wire representations. For example, a typed
  vendor value serialized into 1.6 DataTransfer must still travel as a string.
- Proprietary actions use explicitly registered private routes and carry a
  distinct classification. ADR 0006 permits registered custom CALL actions
  through an explicit registry. They carry no claim of OCA conformance.
  Unchecked payloads and arbitrary unregistered messages belong in the Lab.
  Candidate categories are `standard`, `data-transfer`, `custom-data`,
  `device-variable`, `private-action` and `nonstandard-lab`.
- Configure each endpoint or session with its own immutable registry snapshot.
  Two endpoints in one process can select different vendor codecs for the
  same key. Standard role, action and payload rules still apply, including
  validation of the standard carrier before its extension-specific data.
  Decide how each endpoint handles unknown vendor data. Preserve the original
  representation and report decoding failures as structured diagnostics.
- The candidate codec contract takes untrusted input and returns a typed
  result. Leave schema-library choice to the integrator. JSON-only consumers
  without extensions should install no vendor codec or SOAP dependencies.

```ts
// Proposed API. The application supplies these typed codecs.
const status = defineVendorDataTransfer({
  vendorId: "ExampleVendor",
  messageId: "ReadStatus",
  requestCodec: statusRequestCodec,
  responseCodec: statusResponseCodec,
});

const bootMetadata = defineCustomData({
  action: "BootNotification",
  location: "/chargingStation/customData",
  codec: bootMetadataCodec,
});

const modemSignal = defineDeviceVariable({
  component: "ExampleModem",
  variable: "SignalStrength",
  attributeType: "Actual",
  codec: signalStrengthCodec,
});

const configuredEndpoint = registerExtensions(endpoint, {
  dataTransfer: [status],
  customData: [bootMetadata],
  deviceVariables: [modemSignal],
});

const session = await connect(configuredEndpoint);
// Infer the input and response from the descriptor and validate both.
const result = await callVendorDataTransfer(session, status, { port: 1 });
```

Validate each descriptor against the negotiated version and binding.
For CustomData, check the location and vendor identifier. For the Device Model,
registration describes a codec for a value. Discovery of feature support
remains a separate protocol concern. See T66–T67 in the
[test plan](../testing/test-plan.md) and the
[OCA customization guide](https://openchargealliance.org/wp-content/uploads/2025/05/OCA-Customizing-OCPP-Implementations.pdf)
for standard extension mechanisms.

## Compatibility profiles

[ADR 0014](../decisions/0014-opt-in-compatibility-profiles.md) accepts a part of this
proposal, and sessions implement it: [Compatibility](../rpc.md#compatibility) describes what
they do.

**Accepted**: a strict default, `audit` and `apply`; named rules with a reason, on one action and
direction, that the application puts in an offer; `defineCompatibilityProfile`; validation of the
normalized payload before typed dispatch; the `compatibility` event, which tells the outcome of each
rule, and the opt-in `capture` of the offer, which keeps the original and the normalized payload; the safeguards on signed meter
values and on the limits.

**Not adopted**, and left to the application:

- matching on the vendor, the model or the firmware, with version ranges. A profile lists
  `versions` of OCPP only, and the offer selects it;
- `$.` paths: a path is a JSON Pointer, with `*` for the items of a list;
- profile manifests, their signature, loading and trust;
- the event name `compatibility.rule.applied`: there is one `compatibility` event for each
  message;
- authorization for each tenant or authenticated peer by the SDK: the host chooses the offers that
  a station can get. A source, an owner, test cases and a deprecation review belong to the
  application: a rule has a `reason` only;
- audit that retains raw text: the event has the decoded payload, and a
  [wire inspector](../wire-inspection.md) the text.

The original proposal follows. [#24](https://github.com/open-ocpp-stack/ocpp-ts/issues/24) owned
it as optional v1 work. The existing 1.2/1.5
[specification divergence levels](../validation.md#specification-divergences)
are a distinct mechanism for WSDL/specification disagreements.

Keep validation, compatibility and security policies separate. Strict is the
default. Audit records what a named rule would change and leaves the input
untouched. A transformation requires the application to enable a profile and
authorize its scope for the endpoint, tenant or authenticated peer. Vendor,
model and firmware fields from BootNotification can inform matching after
authorization. Those self-reported fields cannot authorize the profile.

```ts
// Proposed descriptor, which the implementation refuses.
// The host must explicitly approve it for the peer.
const profile = defineCompatibilityProfile({
  id: "example-vendor/example-model/firmware-1",
  appliesTo: {
    ocpp: ["2.0.1"],
    vendor: "ExampleVendor",
    model: "ExampleModel",
    firmware: ">=1.0 <2.0",
  },
  rules: [
    {
      id: "allow-known-optional-null",
      action: "Reset",
      direction: "incoming-response",
      path: "$.statusInfo",
      behavior: "remove-null-optional-property",
      reason: "Documented vendor deviation",
    },
  ],
});
```

The example is hypothetical. It uses the OCPP 2.0.1 response location discussed
in the [peer study](../interop/README.md#coverage-and-decisions). Confirm the
actual vendor, firmware and schema before shipping a rule.

1. Retain the original input, decode defensively and record the diagnostic.
2. Select the application-authorized profile and record which scoped rule was
   applied, skipped or rejected. Give conflicts deterministic handling.
3. In opt-in mode, normalize only the matching field and validate the final
   payload before typed dispatch. Retain the original and normalized verdict
   and the applied rule IDs. Expose payloads according to the capture policy.
4. Associate each rule with a source, rationale, owner, affected versions,
   positive and negative cases, and a deprecation review.

Compatibility preserves authentication, TLS and peer identity, signed payload
integrity, safe XML parsing and time, size and memory limits. Changes to the
wire representation for forwarding remain the host's responsibility.
EVSEDB/OECS could publish versioned, signed profile manifests as a separate
project. The application owns source trust, loading and activation. The SDK
performs no implicit EVSEDB/OECS downloads or profile discovery. See T68–T69.

## Session API alternatives

Settled for 1.6J, 2.0.1J and 2.1J sessions:
[ADR 0001](../decisions/0001-functional-session-api.md), accepted for them,
and [ADR 0011](../decisions/0011-rpc-engine-on-decoded-messages.md) to
[ADR 0015](../decisions/0015-handlers-and-middleware.md) decide the session
API, which [Sessions and RPC](../rpc.md) describes. The text below records
the alternatives as they were proposed. Candidate endpoint factories `createStation` and
`createCsms` accept readonly configuration and injected transport,
authentication, clock, ID and observation ports. The factory provides a
configured endpoint. The successful negotiation provides the session.
Transport readiness leaves any boot acceptance gate to explicitly defined
session or application policy. Keep role and version inference at the call site with literal-preserving
config and discriminated unions. Use `unknown` at trust boundaries, test
negative call sites and measure compiler, editor and declaration costs.

The strict path uses the selected session's request and response types.
The optional dynamic path could provide `matchSession(peer, handlers)` or
`dispatch(session, descriptor)`, with codecs and result discriminants keyed
by version, binding and role. Unsupported action, version or binding should
be an explicit outcome. For example, 1.6 BootNotification takes
`chargePointVendor` and `chargePointModel`. A 2.x variant selects its own
`reason` and `chargingStation` data. Common intent helpers require a
demonstrated semantic mapping. Binding selection takes place before an
exchange and leaves SOAP callbacks and WS-Addressing to the SOAP adapter.
Keep the OCPP version and binding, SOAP envelope version, and pinned
edition/errata distinct in configuration and evidence. The protocol model
defines eligible actions by role. Discovered peer support is a separate
input tracked in [#106](https://github.com/open-ocpp-stack/ocpp-ts/issues/106).

Compare `submit` with a potential `dispatch` or `sendMessage` helper. A CALL
handle follows the response through completion, including on HTTP, even if
the caller does not await it. Consider an operation ID and explicit queued,
written, answered, failed and aborted states. A generic helper that can
perform either interaction would return separate `response` and `one-way`
outcomes. Its one-way outcome reports local write completion.
`send` itself stays exclusive to normative SEND.

An optional object façade could delegate to the same engine.
[ADR 0011](../decisions/0011-rpc-engine-on-decoded-messages.md) adopts neither a façade
nor dynamic dispatch. Compare
Result-first methods and a throwing convenience method with real consumers
before adding either. [ADR 0015](../decisions/0015-handlers-and-middleware.md)
defines what a handler returns and how its failures are reported. Consider functional helpers for result
mapping only if consumer usage warrants them. See T14 and T77–T87.

## Transport, telemetry and Lab follow-ups

- **Transport security** ([#26](https://github.com/open-ocpp-stack/ocpp-ts/issues/26),
  [#27](https://github.com/open-ocpp-stack/ocpp-ts/issues/27)). Candidate ports
  include asynchronous credentials, TLS identity and trust providers, CSMS
  connection authorization and certificate lifecycle hooks. Host adapters may
  read PEM files or use a secret manager or HSM. Keep keys and certificates out
  of observations. Compare listener replacement with in-place reload for new
  connections, and define the effect on existing sessions. Treat
  SignCertificate, CertificateSigned, InstallCertificate and DeleteCertificate
  as versioned protocol messages. Hosts own PKI workflows, CSR approval and
  configured revocation policy. Evaluate TLS 1.2+ and CA/hostname verification
  as defaults under the applicable security profile. Require explicit
  reverse-proxy trust and use disposable keys in test infrastructure. Verify
  TLS defaults and profile rules against the pinned edition and the
  [OCA Security Operations Guide](https://openchargealliance.org/updated-whitepaper-security-operations-guide-version-2/).
- **Events and middleware** ([#22](https://github.com/open-ocpp-stack/ocpp-ts/issues/22),
  [#28](https://github.com/open-ocpp-stack/ocpp-ts/issues/28)).
  Compare a named subscription with a filtered catch-all or bounded
  async iterator. Illustrative event names include
  `transport.handshake.rejected`, `session.opened`,
  `message.validation.failed`, `rpc.call-result-error.received`,
  `security.identity.mismatch` and `compatibility.rule.applied` (a session has `compatibility`
  instead, ADR 0014).
  Set message and byte budgets, choose drop-oldest or
  drop-newest semantics and count losses. Document ordered callback
  delivery and handle async listener rejections. Sessions have
  [middleware](../rpc.md#middleware) around their handlers, with the action, the
  message id, the station identity and cancellation
  ([ADR 0015](../decisions/0015-handlers-and-middleware.md)). Open: other stages,
  middleware scoped to an action, authenticated identity and trace context. For optional OpenTelemetry
  adapters, leave exporter, propagation and sampling to the host and avoid
  station, message, URL or tenant metric labels. The
  [Trace mapping](../wire-inspection.md#open-ocpp-trace-v11-mapping) owns
  message records. Transport lifecycle records need a distinct channel or a
  versioned format decision.
- **Lab** ([#32](https://github.com/open-ocpp-stack/ocpp-ts/issues/32),
  [#33](https://github.com/open-ocpp-stack/ocpp-ts/issues/33)). Candidate
  operations are `connectLab`/`createLabServer`, `sendPayloadUnchecked`,
  `sendText`, `sendSoap`, `receiveRaw`, `replyRaw` and `awaitRawReply`.
  Set up capture before sending. Use explicit reply matching, deadlines
  and bounded collection, including multiple replies, missing IDs, silence
  and close. Prefer a dedicated test connection without access to nominal
  pending calls. Scope mutations to named steps such as pre-parse or pre-send.
  A package boundary improves discoverability and import isolation. The host
  enforces network egress, endpoint and credential restrictions. Keep
  authentication, resource limits and safe XML parsing active. Verify
  reliability from an external consumer using a real controlled transport and
  expose failure details only at layers this transport can observe. See T31–T38.
