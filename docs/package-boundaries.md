# M0 package boundaries

The prerelease is one ESM package, `@open-ocpp-stack/ocpp-ts`. Runtime imports are
side-effect free and portable across Node 26 and Bun. Its public exports are:

| Import suffix        | Responsibility                                   |
| -------------------- | ------------------------------------------------ |
| none                 | Functional SDK facade                            |
| `/model`             | Version, binding, role and message contracts     |
| `/wire`              | Passive, lossless wire inspection prototype      |
| `/rpc`               | Session operations, handlers, results and events |
| `/transports/memory` | In-process negotiation and exchange for M0       |

Future wire codecs own frame encoding and validation. Network transports own
negotiation and I/O. Transport implementations depend on the RPC contract.
SOAP transport and XML codecs need an opt-in installation boundary before
delivery. Toolkit will provide application-facing helpers and Lab will expose
opt-in raw test operations. The viewer, simulator and TCK are downstream
consumers. SDK runtime cannot depend on simulator code, toolkit cannot depend
on the viewer, and model and RPC cannot depend on SOAP. The artifact has zero
runtime dependencies, including optional, peer and bundled dependencies.

## Verification

Run `mise exec -- bun run package:verify` from the workspace root. It builds and
packs the artifact, checks its content, and installs the same file into two
temporary projects. One uses npm and Node, the other uses Bun. Both compile the
public imports and execute the example in [examples/boot-notification.ts](../examples/boot-notification.ts).
The command prints the tarball size, file list and each installed dependency
tree. Set `OCPP_PACK_DIR` to an absolute local directory to retain the tarball.

## M0 exit criteria

| Scope                           | Evidence                                                                     |
| ------------------------------- | ---------------------------------------------------------------------------- |
| Standalone workspace (#9)       | Frozen lockfile, pinned runtimes, CI, and DCO                                |
| Functional contract (#10)       | Compiled positive and negative cases and API ADR                             |
| Normative provenance (#11)      | OCA source manifest, generated capability matrix and notices                 |
| External interoperability (#12) | Pinned harness evidence and simulator fixture inventory                      |
| Packaging (#13)                 | Packed external example, export checks, content allowlist and boundary tests |

The alpha prototype makes no protocol conformance claim. The final conformance
matrix and npm release are tracked by #38 and #41.
