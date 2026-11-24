# Proposed conformance matrix

This is the proposed data model for
[#38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38). It extends the
[pinned normative inventory](../normative-provenance.md#reading-the-matrix)
with implementation and evidence records. Field names and serialization
remain design choices. The existing manifests remain the source of
normative action and schema metadata.

| Concern          | Candidate fields                                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Normative source | `ocppVersion`, `edition`, `errata`, source part/section, `requirementId`, `mandatoryWhen`. Link to the pinned source and, when applicable, a PICS requirement or test case.                                                    |
| Capability       | `binding`, `actor` (station, CSMS or Local Controller where applicable), `direction`, `featureBlock`, `profile`, `action`, `messageKind` (including distinction between CALL and SEND, and binding-specific interactions).     |
| SDK scope        | `sdkLayer` (model, validation, codec, RPC, transport), `schemaStatus`, `runtimeStatus`, `limitations` and any compatibility profile under test. Identify separately any application-owned behavior.                            |
| Evidence         | `unitTestIds`, `interopTestIds`, `octtRefs`, `evidence`. Link stable T01–T110 IDs where relevant. Include reproduction, tested revision, peer pins and roles, configuration, transcript or run, verdict and known limitations. |

Use a stable requirement/capability key derived from version, edition,
errata, binding, actor, direction, action and the requirement or clause as
applicable. One capability can reference multiple requirements and tests.
Do not infer runtime behavior from schema or codec coverage.

## Status taxonomy

| Status                    | Meaning                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `not-applicable`          | The pinned requirement does not apply to this combination. Record the reason.                                                  |
| `unsupported`             | The combination applies but is outside the supported SDK surface.                                                              |
| `planned`                 | Delivery is tracked without evidence of implementation.                                                                        |
| `model-only`              | Model, schema or catalog exists. Identify any codec evidence separately.                                                       |
| `runtime-implemented`     | The SDK layer implements the behavior. Evidence for the advertised scenario is still missing.                                  |
| `tested`                  | Reproducible SDK tests establish the scenario at the stated layer and revision.                                                |
| `interoperability-tested` | A repro and transcript demonstrate an SDK exchange with specified independent peers, versions, bindings, roles and conditions. |

Store evidence independently of support status, including skipped and known
peer issues. An external-peer replay without the SDK is reference evidence.
PICS declarations, OCTT results and OCA certification remain separate
records. Passing SDK tests does not establish certification. See
[OCA OCTT and PICS](https://toolbox.octt.openchargealliance.org/) and
[OCA certification](https://openchargealliance.org/certificationocpp/certification-ocpp-2-0-1/).

Generate a versioned machine-readable view and a navigable rendering from the
normative manifests plus reviewed evidence. Validate that each advertised
capability has applicable normative references and schema coverage,
implementation scope, executable evidence and recorded limitations. Explicitly cover actions, error
behavior, message ID and CALL ordering rules, SEND/CALLRESULTERROR and the
legacy SOAP scope. Mark derived 1.2/1.5 JSON as an SDK compatibility binding.
Track external results and conformance by their actual scope. See T62, T70,
T71, T75, T98 and T110 in the [test plan](../testing/test-plan.md).
