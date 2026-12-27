# SOAP interoperability

The OCPP-S transport of the SOAP package ([SOAP codec](../soap.md#endpoints),
[#31](https://github.com/open-ocpp-stack/ocpp-ts/issues/31)) is run against
independent OCPP 1.6S implementations, in both roles:

- [SteVe](https://github.com/steve-community/steve) 3.15.0 is the reference
  CSMS. Its cell passes only when every exchange succeeds.
- [Java-OCA-OCPP](https://github.com/ChargeTimeEU/Java-OCA-OCPP) `ocpp16s`
  2.0 is negative evidence (owner's decision, 2026-12-13). Its wire is not
  OCPP-S 1.6 (see [why](#why-java-oca-ocpp-is-negative-evidence)), so its
  cells pass only when no exchange succeeds, on either side. A peer that
  starts to interoperate changes the evidence and fails the run: it never
  passes silently.
- A station that [Apache CXF](https://cxf.apache.org/) 4.2.5 generates from
  the pinned OCA 1.6 WSDLs ([`java-cxf/`](../../scripts/interop/soap/java-cxf/))
  is the external station of the SDK's CSMS. Its cell passes only when the
  exchanges it is expected to complete all succeed, and the one it is expected
  to fail is refused the way the SDK refuses it.

A compatibility profile that would accept Java-OCA-OCPP's deviations is
[#337](https://github.com/open-ocpp-stack/ocpp-ts/issues/337), not
implemented. The nominal station path passes against SteVe in CI (`S-steve-16`),
and so do SteVe's callbacks to the station (`S-steve-16-callback`). The
CSMS role passes against the CXF station (`C-cxf-16`), its requests and the
CSMS's callbacks. That station is a WSDL-generated stack, not a charge point
product, and its SOAP stack is SteVe's, so it shows that the CSMS role reads
and writes the WSDLs' wire as a second implementation does. It is not
evidence about any station on the market: no charge point product has a
cell. Outside SteVe's stack, the CSMS role of 1.6 is measured against one
station, the simulator's (`C-sim-16`, [#374](https://github.com/open-ocpp-stack/ocpp-ts/issues/374)):
see [the simulator's station](#the-simulators-station).

The station role also speaks OCPP 1.2 and 1.5 over SOAP to the same SteVe
([#55](https://github.com/open-ocpp-stack/ocpp-ts/issues/55)), see
[OCPP 1.2 and 1.5](#ocpp-12-and-15). The CSMS role of 1.2 and 1.5 is run
against the OCPP-S station of
[ocpp-cp-simulator](https://github.com/shiv3/ocpp-cp-simulator), whose own
SOAP code is what the simulator's move to this SDK must not regress, see
[the simulator's station](#the-simulators-station). These six cells are the
whole of the legacy SOAP evidence.

## Cells

| Cell                     | SDK role | Peer                                                              | Exchanges                                                                                                     | Expected                                                                                                                                                                                                                                                                                                              | Evidence                                                                   |
| ------------------------ | -------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `S-steve-16`             | Station  | SteVe 3.15.0 CSMS, by digest in the compose file                  | BootNotification (Accepted), Heartbeat, StatusNotification                                                    | the three CALLs answered, once each, in order                                                                                                                                                                                                                                                                         | [`S-steve-16.json`](evidence/soap/S-steve-16.json)                         |
| `S-steve-12`             | Station  | SteVe 3.15.0 CSMS, by digest in the compose file                  | the three CALLs of `S-steve-16`, on an OCPP 1.2 station                                                       | the three CALLs answered, once each, in order, boot Accepted, each over HTTP 200 with the `/` form SteVe writes (`urn://Ocpp/Cs/2010/08/CentralSystemService/<Op>Response`)                                                                                                                                           | [`S-steve-12.json`](evidence/soap/S-steve-12.json)                         |
| `S-steve-15`             | Station  | SteVe 3.15.0 CSMS, by digest in the compose file                  | the three CALLs of `S-steve-16`, on an OCPP 1.5 station                                                       | the three CALLs answered, once each, in order, boot Accepted, each over HTTP 200 with its WSDL action (`/<Op>Response`)                                                                                                                                                                                               | [`S-steve-15.json`](evidence/soap/S-steve-15.json)                         |
| `S-steve-16-callback`    | Station  | SteVe 3.15.0 CSMS, by digest in the compose file                  | the three CALLs of `S-steve-16`, then SteVe calls the station back: GetConfiguration, ClearCache              | the CALLs answered; GetConfiguration handled once and read back by SteVe; ClearCache refused by the handler, a `Receiver` Fault on 500, reported by SteVe as a CXF `SoapFault` exception; every answer relates to its request's MessageID, every request addressed to the advertised From                             | [`S-steve-16-callback.json`](evidence/soap/S-steve-16-callback.json)       |
| `S-steve-15-callback`    | Station  | SteVe 3.15.0 CSMS, by digest in the compose file                  | the CALLs of `S-steve-15`, then SteVe calls the station back: GetConfiguration, ClearCache                    | as `S-steve-16-callback`, on OCPP 1.5: SteVe stores the protocol `ocpp1.5S`, the answers carry the 1.5 WSDL actions                                                                                                                                                                                                   | [`S-steve-15-callback.json`](evidence/soap/S-steve-15-callback.json)       |
| `S-steve-12-callback`    | Station  | SteVe 3.15.0 CSMS, by digest in the compose file                  | the CALLs of `S-steve-12`, then SteVe calls the station back: ChangeConfiguration, ClearCache                 | as `S-steve-16-callback`, on OCPP 1.2, which has no GetConfiguration: ChangeConfiguration handled once and read back by SteVe as Accepted; SteVe stores `ocpp1.2S`; the station answers with the canonical action (`urn://Ocpp/Cp/2010/08/:ChargePointService:<Op>Response`)                                          | [`S-steve-12-callback.json`](evidence/soap/S-steve-12-callback.json)       |
| `S-steve-16-unknown`     | Station  | SteVe 3.15.0 CSMS, by digest in the compose file                  | BootNotification, Heartbeat, StatusNotification, from a station SteVe does not know                           | boot Rejected; Heartbeat and StatusNotification each refused as SteVe refuses an unknown station                                                                                                                                                                                                                      | [`S-steve-16-unknown.json`](evidence/soap/S-steve-16-unknown.json)         |
| `S-steve-16-unknown-cxf` | Station  | SteVe 3.15.0 CSMS, by digest in the compose file                  | the CALLs of `S-steve-16-unknown`, with `soap: { cxfFaults: true }`                                           | boot Rejected; Heartbeat and StatusNotification each read as SteVe's `Sender`/`SecurityError` Fault, `remote`, with the deviations `cxf-fault-action` and `sender-on-500`                                                                                                                                             | [`S-steve-16-unknown-cxf.json`](evidence/soap/S-steve-16-unknown-cxf.json) |
| `S-oca-16`               | Station  | Java-OCA-OCPP `ocpp16s` 2.0 CSMS                                  | BootNotification, Heartbeat, StatusNotification                                                               | a session opened; each of the three CALLs lost (`outcome-unknown`)                                                                                                                                                                                                                                                    | [`S-oca-16.json`](evidence/soap/S-oca-16.json)                             |
| `C-oca-16`               | CSMS     | Java-OCA-OCPP `ocpp16s` 2.0 station                               | BootNotification, Heartbeat                                                                                   | both requests answered 400 `Sender`/`ActionNotSupported`; neither CALL of the station confirmed                                                                                                                                                                                                                       | [`C-oca-16.json`](evidence/soap/C-oca-16.json)                             |
| `C-cxf-16`               | CSMS     | a station generated by Apache CXF 4.2.5 from the pinned 1.6 WSDLs | BootNotification, Heartbeat, StatusNotification; then the CSMS calls back GetConfiguration, Reset, ClearCache | the station's three CALLs confirmed (boot Accepted), one session; GetConfiguration and Reset answered as the station answers them; ClearCache refused by the station with an exception, whose CXF Fault the SDK refuses (`invalid-response`, `action-mismatch`); every request and callback answered on its MessageID | [`C-cxf-16.json`](evidence/soap/C-cxf-16.json)                             |

SteVe registers an unknown station at its WebSocket handshake only. Over
SOAP, the BootNotification of a station missing from its database is
Rejected, and every later CALL refused with a `SecurityError` Fault (SteVe
3.15.0, `CentralSystemService16_Service.bootNotification` and
`MessageHeaderInterceptor`). So `S-steve-16` inserts its station into
SteVe's database first, and `S-steve-16-unknown` keeps that refusal as a
cell of its own.

What a cell requires is exact: the CALLs of each side in order and once
each, and for every failure the kind of failure the peer is known to cause.
An operation missing or repeated, or a failure of another kind (a network
error where a Fault is expected), fails the cell, whatever the committed
evidence says. In `S-steve-16-unknown`, a CALL ends as `invalid-response` with
`action-mismatch`, the default; in `S-steve-16-unknown-cxf`, as SteVe's
`Sender`/`SecurityError` Fault naming exactly the deviations `cxf-fault-action`
and `sender-on-500`; and as nothing else.

A peer process that does not start, exits before its cell ends, exits
non-zero or writes a line outside its event contract
(`isPeerEvent`, which the tests hold to the `Events.emit` calls of the Java
sources) is a harness failure, reported as such: never evidence that the
peer does not interoperate.

Each cell records what the SDK's side reported (`sdk`: for a failure, its kind, the SDK's message, a Fault's code
and subcodes), the actions it sent
(`sent`), the status and Fault of each answer it gave (`answers`) and the
peer's events (`peer`), normalised: ports, UUIDs and times are replaced, keys
sorted, so that two runs compare byte for byte.

`S-steve-16` is the first external interoperability of the SOAP transport:
SteVe accepts the boot and answers the Heartbeat and the StatusNotification,
each with HTTP 200 and its WSDL action.

`S-steve-16-callback` is the CSMS-initiated direction. The station
advertises its own service in the `wsa:From` of its BootNotification; SteVe
stores it as the station's endpoint on a task of its own, so the harness waits
until steve-db holds it, then sends each operation through SteVe's REST API
(`/steve/api/v1/operations`, Basic auth, with a fixture API password the
harness sets in steve-db). The cell also records the addressing of each
callback (`exchanges`: action, MessageID and To of the request, action and
RelatesTo of the answer), what the station's handlers received (`handled`),
the endpoint SteVe stored (`endpoint`) and SteVe's report of each operation
(`steve`).

What SteVe 3.15.0 does, as measured: it addresses each callback to the
advertised From, with its WSDL action and a MessageID, and the SDK's answer
relates to that MessageID. SteVe reads the GetConfiguration answer back as a
success. The ClearCache handler answers a CALLERROR, `InternalError`, which
the SDK sends as a `Receiver` Fault on HTTP 500 with the WS-Addressing fault
action, and its description after the code in the reason ([#462](https://github.com/open-ocpp-stack/ocpp-ts/issues/462)); SteVe reports it as an exception of its CXF client,
`org.apache.cxf.binding.soap.SoapFault: InternalError: Refused by the interop harness`, not as an OCPP error
response, and never as a success.

`S-steve-16-unknown` shows how SteVe, on Apache CXF, writes a Fault, and that
the SDK does not read it as one today: both calls fail `invalid-response`
(`action-mismatch`), not as the `Sender`/`SecurityError` Fault SteVe sent.
The Fault deviates from what the codec accepts in two ways:

- its `wsa:Action` is CXF's default for an undeclared fault,
  `urn://Ocpp/Cs/2015/10/:CentralSystemService:Heartbeat:Fault:SoapFault`,
  where the codec accepts only the two WS-Addressing fault actions, since the
  WSDLs declare no fault;
- it is carried with HTTP 500, where SOAP 1.2 Part 2 §7.5.2.2 gives 400 to a
  `Sender` Fault, and the channel requires that status.

The SDK stays strict by default
([#341](https://github.com/open-ocpp-stack/ocpp-ts/issues/341)): the cell
records that refusal. `S-steve-16-unknown-cxf` runs the same station with the
opt-in `soap: { cxfFaults: true }`, which reads such a Fault, and only for the
operation called, as `remote`, naming each tolerance in `details.deviations`
(see [Faults of an Apache CXF peer](../soap.md#faults-of-an-apache-cxf-peer)).
That is evidence that the tolerance reads SteVe's Fault, not a claim that
SteVe's Fault is OCPP-S 1.6.

What the negative cells show today:

- `S-oca-16`: the Java CSMS accepts the SDK's requests at the HTTP level and
  never answers them: it compares `wsa:To` with `http://host:port` as a
  string, where the SDK sends the WHATWG-normalised URL with its trailing `/`,
  and drops the message on a mismatch. Every CALL of the SDK ends
  `outcome-unknown` after its 5 s deadline.
- `C-oca-16`: the SDK's CSMS refuses each request of the Java station with
  400 and a `Sender` Fault, subcode `ActionNotSupported`: the station puts the
  body of a Central System operation in the Charge Point namespace. The
  station's CALLs time out; no logical session is opened.

## OCPP 1.2 and 1.5

Each of these cells runs a station of one version: a SOAP endpoint carries a
single OCPP version ([one version per endpoint](../soap.md#one-version-per-endpoint)),
and SteVe stores the station under the SOAP protocol of the version it booted
with (`ocpp1.2S`, `ocpp1.5S`), which the callback cells check.

What SteVe 3.15.0 does, as measured:

- On 1.5, it answers each CALL with the action of the 1.5 WSDL,
  `/<Op>Response`, as on 1.6.
- On 1.2, whose WSDL declares no action for an output, it answers with the
  `/` form, `urn://Ocpp/Cs/2010/08/CentralSystemService/<Op>Response`. The
  codec reads that form as the alternative of that one response only; it
  writes the canonical `:` form
  ([the 1.2 response actions](../soap.md#the-12-and-15-dialects)). The
  cell requires the `/` form: a SteVe that changed its action changes the
  evidence.
- SteVe addresses its 1.5 GetConfiguration and its 1.2 ChangeConfiguration to
  the advertised From, with the input action of the WSDL (`/<Op>`), and reads
  the station's answer back as a success. On 1.2 that answer carries the `:`
  form, `urn://Ocpp/Cp/2010/08/:ChargePointService:ChangeConfigurationResponse`,
  which SteVe accepts.
- The refused ClearCache is reported, on both versions, as on 1.6: the
  exception `org.apache.cxf.binding.soap.SoapFault: InternalError: Refused by the interop harness`.

This is interoperability with one CSMS, SteVe 3.15.0 on Apache CXF, in the
station role. The CSMS role of 1.2 and 1.5 is measured against one station,
[the simulator's](#the-simulators-station), which is a simulator and not a
charge point product. No other SOAP stack has been measured on these versions.

## The simulator's station

`C-sim-16`, `C-sim-15` and `C-sim-12` run the CLI of
[ocpp-cp-simulator](https://github.com/shiv3/ocpp-cp-simulator) at commit
`5d7e6fce` (`SIMULATOR_COMMIT` in the harness). The harness refuses another
commit, a checkout with local changes, a `node_modules` that departs from the
checkout's `bun.lock`, and a `bun` other than the one its `.tool-versions` pins,
1.4.3 at that commit. The station is the one the simulator ships: its
daemon mode, one OCPP-S station of the version, which hosts its callback
endpoint. The harness drives it with the CLI's own client mode (`--send`):
`authorize`, `start_transaction`, `send_meter_value`, `heartbeat`,
`stop_transaction`. The SDK's CSMS then calls it back with every CS-to-CP
operation of the version except Reset, which reboots the station, and those
that need a fixture (a reservation, a local list, a firmware or diagnostics
location, a charging profile to set). On 1.6 these are eleven, TriggerMessage of
a Heartbeat, ClearChargingProfile and GetCompositeSchedule among them, and the
cell waits for the triggered Heartbeat.

| Cell       | SDK role | Peer                                    | Expected                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Evidence                                                 |
| ---------- | -------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `C-sim-16` | CSMS     | ocpp-cp-simulator `5d7e6fce`, OCPP 1.6S | the station's 14 requests of `C-sim-15`, then the Heartbeat TriggerMessage asked for, in order, each valid and answered on HTTP 200 with its WSDL action and on its MessageID, no error logged by the simulator; then GetCompositeSchedule refused (`invalid-response`, `invalid-body`: its `chargingSchedule` has no `chargingSchedulePeriod`, which the 1.6 WSDL requires at least once), and the ten other callbacks answered as listed in the harness      | [`C-sim-16.json`](evidence/soap-simulator/C-sim-16.json) |
| `C-sim-15` | CSMS     | ocpp-cp-simulator `5d7e6fce`, OCPP 1.5S | the station's 14 requests, in order, each valid and answered on HTTP 200 with its WSDL action and on its MessageID, no error logged by the simulator; then UnlockConnector refused (`invalid-response`, `PropertyConstraintViolation`: the station answers `Unlocked`, a 1.6 status), and ChangeConfiguration, GetConfiguration, ClearCache, ChangeAvailability, RemoteStopTransaction, GetLocalListVersion and DataTransfer answered as listed in the harness | [`C-sim-15.json`](evidence/soap-simulator/C-sim-15.json) |
| `C-sim-12` | CSMS     | ocpp-cp-simulator `5d7e6fce`, OCPP 1.2S | the BootNotification valid and answered with the canonical `:` action, which the simulator refuses ("SOAP Action must be /BootNotificationResponse"), so it sends nothing more; then each of five callbacks answered by the station with `/<Op>Response`, which the SDK refuses as `action-mismatch`                                                                                                                                                           | [`C-sim-12.json`](evidence/soap-simulator/C-sim-12.json) |

What the cells measured, before they could pass:

- **Fixed in the SDK.** The simulator required a `MessageID` and a `To` on
  every response, as OCPP-S 1.6 §3.5 and §3.9 do, and the SDK wrote neither:
  every 1.5 answer was refused. A reply now carries both
  ([the channel](../soap.md#the-channel-of-a-session)).
- **The simulator's, recorded.** On 1.2 it reads a response action only in the
  `/` form, `.../<Op>Response`, and refuses the canonical `:` form that the
  codec writes ([the 1.2 response actions](../soap.md#the-12-and-15-dialects))
  and that CXF with the WSDL and Metro write. As a 1.2 station, it answers with
  the 1.5 and 1.6 form `/<Op>Response`, which no 1.2 source derives and the SDK
  refuses. As a 1.5 station, it answers UnlockConnector with `Unlocked`, a 1.6
  status. As a 1.6 station, it answers GetCompositeSchedule with a
  `chargingSchedule` that has no `chargingSchedulePeriod`. The SDK refuses
  each as it would from any peer, with no tolerance for it.

What `C-sim-16` shows is the CSMS role of 1.6 interoperating with an OCPP-S
stack that shares nothing with SteVe's: the simulator's is TypeScript, its own
envelope and addressing code over fast-xml-parser, and no CXF, JAX-WS or
generated WSDL code. That is the measurement
[#374](https://github.com/open-ocpp-stack/ocpp-ts/issues/374) asks for. What it
does not show:

- It is a simulator, not a charge point product, and one implementation: no
  station on the market has a cell.
- The station role of 1.6 has no peer outside SteVe's stack.
- It holds for the pinned commit only. The simulator is to move onto this SDK
  (M5), and from then on it is no independent peer: a later commit is a
  regression test of that move, not interoperability evidence.

Every 1.2 request the simulator sends past its boot was decoded and validated
too, in a run with its 1.2 action check widened to the `:` form: none was
refused. That run changed the simulator, so it is not evidence and has no
cell. The cells are not run in CI, which has no checkout of the simulator; their
evidence is kept apart, in [`evidence/soap-simulator/`](evidence/soap-simulator/),
so that CI's comparison of [`evidence/soap/`](evidence/soap/) does not miss them.

## The CXF station

[`java-cxf/`](../../scripts/interop/soap/java-cxf/) is a station whose
classes CXF's `wsdl2java` generates from the two pinned 1.6 WSDLs.
[`extract-wsdl.py`](../../scripts/interop/soap/extract-wsdl.py) writes them
from the OCA archive and checks the archive's digest and each WSDL's against
the provenance manifest, or reads loose copies with `--wsdl-dir` and checks
those. It sends its CALLs with WS-Addressing 1.0 and a `wsa:From` naming its
own ChargePointService, which the cell's callback policy accepts for that
address and identity only. Of the CSMS's three callbacks, it answers
GetConfiguration and Reset and refuses ClearCache by throwing an exception.

That refusal shows the limit of the opt-in reading of CXF Faults
([#341](https://github.com/open-ocpp-stack/ocpp-ts/issues/341)): CXF names an
undeclared fault after the exception thrown, so this Fault's action is
`urn://Ocpp/Cp/2015/10/:ChargePointService:ClearCache:Fault:UnsupportedOperationException`,
not SteVe's `...:Fault:SoapFault`. The SDK refuses it as `action-mismatch`,
the default; the cell runs without the option.

Measured with this station: the SDK's CSMS answers its requests 200 with the
response action and `RelatesTo` of each request, and its callbacks reach the
`From` address, each answered on its `MessageID`.

## Why Java-OCA-OCPP is negative evidence

Measured on `eu.chargetime.ocpp:ocpp16s:2.0`, its wire deviates from the OCPP
1.6S WSDLs and from SOAP 1.2 with WS-Addressing 1.0:

- it uses the WS-Addressing 2004/08 submission namespace;
- `wsa:From` is bare text, without an `Address` element;
- `wsa:MessageID` is a bare UUID, not a URI;
- the station writes the body and header of Central System operations in the
  Charge Point namespace;
- its CSMS requires `wsa:To` to equal `http://host:port` exactly, and hangs
  rather than fault on a mismatch.

The SDK's codec refuses each of these, as the codec's
[refusals](../soap.md#refusals) say.
[IZIVIA/ocpp-toolkit](https://github.com/IZIVIA/ocpp-toolkit) 3.0.0 was
evaluated as another peer: it speaks WS-Addressing 1.0 and accepts every
envelope of the SDK, but writes the elements of a payload in its own order
rather than the WSDL's `xs:sequence`, which the codec refuses as
`invalid-body`; reported upstream as
[IZIVIA/ocpp-toolkit#218](https://github.com/IZIVIA/ocpp-toolkit/issues/218).
It has no cell.

## Reproduce

The harness is [`run-soap.mjs`](../../scripts/interop/soap/run-soap.mjs). It
imports the built packages, so build first. The Java peers
([`java-oca/`](../../scripts/interop/soap/java-oca/)) need a JDK 17 or later
and Maven, which fetches them from Maven Central:

```sh
mise exec -- bun run build
mise exec -- node scripts/interop/soap/run-soap.mjs <new-output-directory>
for cell in S-oca-16 C-oca-16; do
  diff -u docs/interop/evidence/soap/$cell.json <new-output-directory>/evidence/$cell.json
done
```

The CXF station needs the same JDK and Maven, and the OCA download host (or
`--wsdl-dir` with copies of the two WSDLs, whose digests are still checked):

```sh
mise exec -- node scripts/interop/soap/run-soap.mjs <cxf-output-directory> --peer cxf
diff -u docs/interop/evidence/soap/C-cxf-16.json <cxf-output-directory>/evidence/C-cxf-16.json
```

SteVe needs Docker and access to GHCR. Its
[compose file](../../scripts/interop/soap/steve/compose.yaml) pins the same
images, by digest, as the Open OCPP TCK's SteVe driver, publishes the
endpoint on loopback only; the harness registers the stations of `S-steve-16`,
`S-steve-12`, `S-steve-15` and the three callback cells, and the API password
of the callback cells, with
`docker compose exec` on the database. The
station's own service listens on every interface so that SteVe can reach it
as `host.docker.internal`:

```sh
docker compose -f scripts/interop/soap/steve/compose.yaml up --detach --wait
mise exec -- node scripts/interop/soap/run-soap.mjs <other-new-output-directory> --peer steve
for cell in S-steve-16 S-steve-12 S-steve-15 S-steve-16-callback S-steve-15-callback \
  S-steve-12-callback S-steve-16-unknown S-steve-16-unknown-cxf; do
  diff -u docs/interop/evidence/soap/$cell.json <other-new-output-directory>/evidence/$cell.json
done
docker compose -f scripts/interop/soap/steve/compose.yaml down --volumes
```

The simulator's cells need [Bun](https://bun.sh) and a checkout of the
simulator at `SIMULATOR_COMMIT`, with its dependencies installed:

```sh
git clone https://github.com/shiv3/ocpp-cp-simulator <checkout>
git -C <checkout> checkout 5d7e6fceb943c2b069d3cf526056416fd0aa63dd
(cd <checkout> && GITHUB_TOKEN=$(gh auth token) bun install --frozen-lockfile)
mise exec -- node scripts/interop/soap/run-soap.mjs <sim-output-directory> --peer simulator --simulator-dir <checkout>
for cell in C-sim-16 C-sim-15 C-sim-12; do
  diff -u docs/interop/evidence/soap-simulator/$cell.json <sim-output-directory>/evidence/$cell.json
done
```

Run it with the `bun` of the checkout's `.tool-versions`, 1.4.3, first on the
`PATH`: the harness runs the station with that `bun` and refuses any other.
The install reads `@open-ocpp-trace/*` from GitHub Packages, which needs a token
with `read:packages`. The station does not load them, so without such a token
drop their entries from the lock for the install only, and restore it:

```sh
(cd <checkout> && grep -v '"@open-ocpp-trace/' bun.lock > bun.lock.install \
  && cp bun.lock bun.lock.orig && mv bun.lock.install bun.lock \
  && bun install --frozen-lockfile; mv bun.lock.orig bun.lock)
```

Every other package is then installed at its locked version, which the harness
checks package by package against `bun.lock` (`installDrift`): every package a
workspace reaches, except the `@open-ocpp-trace/*` packages and what only they
reach, those bundled in their parent's tarball, and another platform's. The committed evidence was recorded this way, with Bun
1.4.3.

Each run writes the cells of one peer, so compare each with its own files;
CI compares the three runs together with the whole directory. `--write-evidence`
copies the cells of a run that passed to [`evidence/soap/`](evidence/soap/),
and copies nothing when any cell failed. The harness exits 1 when a cell
failed, a peer failed or the Java peers did not build, 2 on a usage error.
Whatever ends a cell, the scope of the cell stops its peer processes, waits
for their exit, and closes its servers and endpoints.

## Continuous verification

The job `soap-interop` of [`interop.yml`](../../.github/workflows/interop.yml)
runs both peers on a pull request or a push to `main` that changes
`packages/soap/**` or one of the paths of
[`sdk-interop`](README.md#triggers), and by hand. It fails when a cell fails,
when the evidence of both runs together differs from
[`evidence/soap/`](evidence/soap/) (each recorded cell is then printed as an
annotation of the run), or when the evidence holds a credential or a host
path. It uploads the artifact `soap-interop`, kept 14 days, with SteVe's log.
Like `sdk-interop`, it is [not a required check](README.md#not-a-required-check).
