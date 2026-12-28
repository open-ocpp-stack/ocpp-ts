# Performance

What the hot paths of the SDK cost, how to measure them, and where that cost comes from
([#140](https://github.com/open-ocpp-stack/ocpp-ts/issues/140)). After a build, with the
runtime to measure:

```sh
mise exec -- node scripts/benchmark-hot-paths.mjs [rounds] [--baseline <checkout>]
mise exec -- bun scripts/benchmark-hot-paths.mjs [rounds] [--baseline <checkout>]
```

It measures, on six messages from an empty Heartbeat to a NotifyReport of 100 variables:

- `decodeFrame` and `encodeFrame`, next to `JSON.parse` and `JSON.stringify`;
- the validation of a payload, next to Ajv standalone code with the same schemas, the same
  formats and `allErrors: true`: the reference of the
  [differential tests](decisions/0004-in-house-json-schema-subset-engine.md), which gives the
  same verdicts;
- the SOAP codec;
- a CALL and its reply over a memory link, both sessions in one process;
- 50 stations that call at once over a loopback WebSocket: rate and latency;
- the cold start: the imports, then the first message of each kind.

The throughput of the validation engine on every vendored schema, and its memory, are measured
by `scripts/benchmark-json-schema.mjs`. Many connections, their memory and saturation are measured
[apart](#under-load). Hostile input belongs to
[#39](https://github.com/open-ocpp-stack/ocpp-ts/issues/39).

## What the columns say

- **µs** is the time elapsed for one call: the median over the rounds, each in its own process.
  It is the figure to compare.
- **Process CPU** is the CPU time of the whole process divided by the calls
  (`process.cpuUsage()`). It includes the threads of the runtime, such as the compiler and the
  garbage collector, and for a session both of its sides. It is not the latency of a call.
- **KiB allocated**, under Node.js only, is how much the heap grew in a loop during which no
  collection ran. A loop in which one ran is thrown away and made again, shorter, because the
  heap would then have grown by less than what was allocated.
- **Best round** and **spread**, the slowest round over the fastest one, supplement the median.
  The best rounds of two columns may be two different runs.

## Reading a regression

The measure is run by hand, before and after a change of a hot path. `--baseline` names a
checkout of the commit to compare with, built too; its processes alternate with those of the
change. Compare only runs on the same machine, with the same versions of the runtimes.

- Look at `JSON.parse`, `JSON.stringify` and Ajv first. They are the same code on both sides,
  so how far their ratio is from 1 is the noise of the run. Past 5 %, run it again, with more
  rounds: a machine that is slower half of the time needs about nine.
- The allocations hardly depend on the machine: a rise there is real.

These are thresholds to investigate from, on Node.js or on Bun. They are not CI gates: the
speed of a shared runner varies more than that.

| Median of                                                            | Threshold |
| -------------------------------------------------------------------- | --------: |
| `decodeFrame`, `encodeFrame`, `validate`, SOAP codec, on any message |     +10 % |
| A CALL and its reply over a memory link, or over a socket            |     +10 % |
| KiB allocated, on any message                                        |     +10 % |
| Imports, first message of each kind                                  |     +20 % |

Past one of them, give the tables in the pull request, with the reason. A threshold asks for an
explanation, it does not refuse a change: a check that conformance or security needs is worth
its cost.

## Baseline of 0.0.1-alpha.7

Measured on 2026-12-28 on `4ec1c7c`, which has the code of 0.0.1-alpha.7: Node.js 26.15.1 and
Bun 1.5.0, linux x64, 4 × Intel(R) Xeon(R) Processor @ 2.10GHz, medians of 9 rounds.

This is the reference that later versions are compared with: add their baselines after it, and
keep this one. The figures say what is dear and what is cheap, not what another machine will show.

Time elapsed, in µs:

| Message                                     | `JSON.parse` | `decodeFrame` | `JSON.stringify` | `encodeFrame` | `validate` | Ajv standalone |
| ------------------------------------------- | -----------: | ------------: | ---------------: | ------------: | ---------: | -------------: |
| Heartbeat 1.6, Node.js                      |         0.23 |          0.33 |             0.23 |          1.14 |       0.20 |           0.03 |
| Heartbeat 1.6, Bun                          |         0.11 |          0.22 |             0.09 |          0.86 |       0.27 |           0.02 |
| MeterValues 1.6, Node.js                    |         2.24 |          2.46 |             0.79 |          8.29 |       7.76 |           1.11 |
| MeterValues 1.6, Bun                        |         0.64 |          0.80 |             0.49 |          5.03 |       8.27 |           0.69 |
| SetChargingProfile 1.6, 24 periods, Node.js |         4.67 |          4.97 |             2.31 |          23.7 |       7.76 |           1.99 |
| SetChargingProfile 1.6, 24 periods, Bun     |         1.42 |          1.56 |             1.13 |          13.5 |       9.07 |           1.11 |
| TransactionEvent 2.0.1, Node.js             |         2.09 |          2.34 |             0.83 |          8.62 |       4.87 |           1.97 |
| TransactionEvent 2.0.1, Bun                 |         0.59 |          0.74 |             0.51 |          5.01 |       5.36 |           1.40 |
| TransactionEvent 2.0.1, invalid, Node.js    |         2.04 |          2.25 |             0.81 |          8.32 |       7.05 |           2.07 |
| TransactionEvent 2.0.1, invalid, Bun        |         0.58 |          0.72 |             0.49 |          5.14 |       7.43 |           1.55 |
| NotifyReport 2.0.1, 100 variables, Node.js  |          105 |           107 |             34.4 |           476 |        191 |           40.3 |
| NotifyReport 2.0.1, 100 variables, Bun      |         37.4 |          38.4 |             12.0 |           277 |        215 |           23.3 |

KiB allocated, Node.js:

| Message                            | `JSON.parse` | `decodeFrame` | `JSON.stringify` | `encodeFrame` | `validate` | Ajv standalone |
| ---------------------------------- | -----------: | ------------: | ---------------: | ------------: | ---------: | -------------: |
| Heartbeat 1.6                      |         0.19 |          0.43 |             0.08 |          2.00 |       0.41 |           0.09 |
| MeterValues 1.6                    |         0.91 |          1.15 |             0.55 |          11.9 |       4.19 |           1.26 |
| SetChargingProfile 1.6, 24 periods |         1.97 |          2.21 |             1.14 |          41.5 |       10.5 |           2.46 |
| TransactionEvent 2.0.1             |         0.91 |          1.15 |             0.54 |          13.6 |       2.85 |           2.57 |
| TransactionEvent 2.0.1, invalid    |         0.86 |          1.10 |             0.52 |          13.3 |       4.05 |           3.19 |
| NotifyReport 2.0.1, 100 variables  |         33.6 |          34.1 |             23.3 |           789 |        195 |           93.8 |

| SOAP 1.6, µs                       | Encode, Node.js | Decode, Node.js | Encode, Bun | Decode, Bun |
| ---------------------------------- | --------------: | --------------: | ----------: | ----------: |
| Heartbeat 1.6                      |            5.50 |            62.1 |        4.00 |        74.1 |
| MeterValues 1.6                    |            32.6 |             169 |        29.0 |         167 |
| SetChargingProfile 1.6, 24 periods |            74.8 |             411 |        66.7 |         402 |

| Session and start                              | Node.js |   Bun |
| ---------------------------------------------- | ------: | ----: |
| Heartbeat 1.6 and its reply, memory link, µs   |    43.2 |  26.6 |
| The same, process CPU µs                       |    76.7 |  53.5 |
| MeterValues 1.6 and its reply, memory link, µs |    82.2 |  49.2 |
| The same, process CPU µs                       |     122 |  59.4 |
| MeterValues over 50 sockets, CALLs per second  |    7419 | 12684 |
| The same, process CPU µs per CALL              |     196 |   125 |
| The same, latency p50, ms                      |    6.00 |  3.48 |
| The same, latency p99, ms                      |    13.9 |  7.28 |
| Imports, 1.6 and 2.0.1 schemas, ms             |    42.8 |  17.4 |
| First use, 6 messages, ms                      |    9.78 |  15.2 |

## Baseline after #493

Measured on 2026-12-28 on `2ba0af1`, the head of
[#493](https://github.com/open-ocpp-stack/ocpp-ts/pull/493) merged as `95d67a9`, on the machine and
the runtimes of the baseline above, medians of 9 rounds. Its processes alternated with those of
`4ec1c7c`: in brackets, the ratio to what that commit gave in the same run.

| Message                            | Encode, Node.js, µs | Validate, Node.js, µs | Encode, Bun, µs | Validate, Bun, µs |  Encode, KiB | Validate, KiB |
| ---------------------------------- | ------------------: | --------------------: | --------------: | ----------------: | -----------: | ------------: |
| Heartbeat 1.6                      |        0.69 (×0.63) |          0.20 (×1.02) |    0.67 (×0.79) |      0.27 (×0.99) | 1.10 (×0.55) |  0.45 (×1.10) |
| MeterValues 1.6                    |        5.38 (×0.66) |          2.95 (×0.37) |    3.85 (×0.74) |      2.99 (×0.37) | 4.13 (×0.35) |  2.03 (×0.49) |
| SetChargingProfile 1.6, 24 periods |        12.6 (×0.48) |          7.31 (×0.91) |    9.38 (×0.76) |      8.10 (×0.93) | 10.9 (×0.26) |  7.20 (×0.68) |
| TransactionEvent 2.0.1             |        5.22 (×0.61) |          3.14 (×0.63) |    3.86 (×0.81) |      3.17 (×0.60) | 4.30 (×0.32) |  2.05 (×0.72) |
| TransactionEvent 2.0.1, invalid    |        5.11 (×0.58) |          5.40 (×0.75) |    3.80 (×0.80) |      5.27 (×0.72) | 4.28 (×0.32) |  3.74 (×0.92) |
| NotifyReport 2.0.1, 100 variables  |         276 (×0.58) |           147 (×0.74) |     193 (×0.72) |       172 (×0.79) |  255 (×0.32) |   113 (×0.58) |

| Session                                        |      Node.js |           Bun |
| ---------------------------------------------- | -----------: | ------------: |
| Heartbeat 1.6 and its reply, memory link, µs   | 35.1 (×0.73) |  24.0 (×0.88) |
| MeterValues 1.6 and its reply, memory link, µs | 45.3 (×0.54) |  33.3 (×0.67) |
| MeterValues over 50 sockets, CALLs per second  | 9438 (×1.26) | 18146 (×1.37) |
| The same, process CPU µs per CALL              |  160 (×0.84) |  95.8 (×0.81) |
| The same, latency p50, ms                      | 4.45 (×0.75) |  2.47 (×0.73) |
| The same, latency p99, ms                      | 12.0 (×0.91) |  5.73 (×0.81) |

Decoding, the SOAP codec and the imports did not change past the noise.

## Where the time goes

In the baseline of 0.0.1-alpha.7, before #493:

- **Decoding** is `JSON.parse`, plus 0.1 to 0.3 µs for the checks of the envelope, at any size:
  what a large frame adds is within the noise.
- **Encoding** costs 5 to 14 times `JSON.stringify` on Node.js, 9 to 23 times on Bun. The encoder reads each value once, refuses
  what JSON would drop or rewrite, and writes a copy of what it has checked: the text is that
  of the values checked, whatever a getter or a `Proxy` answers next ([ADR 0005][adr5]). The
  copy is what costs, in time and in allocations: 11.9 KiB for a MeterValues whose text is
  0.5 KiB.
- **Validation** costs most in the enums. A `measurand` has 22 values in OCPP 1.6, and each one
  was compared with the value in turn; #493 looks it up in a set. Checking the formats costs
  0.2 to 0.4 µs for a small message.
- **SOAP** decoding costs 70 to 340 times the JSON one. More than 80 % of it is reading the XML,
  mostly in `fast-xml-parser`; the policy on XML and the reading of the values share the rest.
- **A session** adds the queues, the timers, the events and the promises. The codec
  and the validation, on both sides, are about a tenth of the time of a Heartbeat and its
  reply, and a third of that of a MeterValues.

## Next to Ajv

The engine reads the schemas at run time, without generated code, in 27 KiB
([ADR 0004][adr4]). It is slower than Ajv, which compiles each schema to JavaScript. In
0.0.1-alpha.7, under the same policy, Ajv standalone is 2 to 7 times faster on Node.js, and 4 to
13 times on Bun.

An application that changes from Ajv to this SDK often changes its policy too, and must not
read that as the cost of the engine. The simulator ran Ajv without the formats, on code
compiled at run time. In µs, on Node.js 26.15.1 and Bun 1.5.0, median of 3 runs:

| Validator and policy                               | MeterValues 1.6 | TransactionEvent 2.0.1 | NotifyReport 2.0.1 |
| -------------------------------------------------- | --------------: | ---------------------: | -----------------: |
| SDK, formats checked                               |     8.04 / 8.33 |            4.96 / 5.05 |          204 / 214 |
| SDK, `formats: "ignore"`                           |     7.78 / 7.91 |            4.70 / 4.83 |          201 / 212 |
| Ajv standalone, formats checked                    |     1.13 / 0.68 |            2.01 / 1.41 |        43.0 / 22.1 |
| Ajv standalone, formats ignored                    |     0.51 / 0.20 |            0.72 / 0.44 |        44.9 / 19.8 |
| Ajv compiled at run time, options of the simulator |     0.20 / 0.13 |            0.41 / 0.27 |        18.9 / 29.1 |

## In the simulator

[`scripts/bench/steppedAdvanceBench.ts`][stepped] of the simulator runs 200 stations that
charge, on a stepped clock, over real WebSockets: one MeterValues a minute each. Its first four
migration lots ([ocpp-cp-simulator#1817][s1817]) made a frame cost more: 0.23 to 0.30 ms there,
×1.30. Measured here on the commits before and after them, Bun 1.5.0, the runs alternating:

| Simulator                                                 | Median, µs per frame | Fastest | Runs |
| --------------------------------------------------------- | -------------------: | ------: | ---: |
| Before the migration (`343e5c91`)                         |                  166 |     157 |   18 |
| After lots 1 to 4 (`b432af02`), with the SDK of `4ec1c7c` |                  198 |     189 |   18 |
| The same, `encodeFrame` replaced by `JSON.stringify`      |                  182 |     178 |    8 |
| The same, and a validation that accepts everything        |                  176 |     170 |    8 |

The migration costs about 32 µs a frame here, ×1.19. The checked copy of the encoder accounts
for about 16 µs of it and the validation for about 6 µs. About 10 µs are left with a codec and
a validation that check nothing: they are in the code of the simulator that adapts to the SDK.
So no change of the SDK alone brings the simulator back to where it was.

These lots use the codec and the validation, not the sessions.

### On the sessions

The same bench once every CALL of the simulator goes through a session of the SDK
([ocpp-cp-simulator#1831][s1831], not merged at the time), medians of 9 alternating rounds.
The machine ran slower than for the table above: compare the ratios, not the times. "Log off"
is the bench at log level `error`, as a server can run.

| Simulator                                                | Median, µs per frame | Fastest to slowest | Ratio | Log off, median | Log off, ratio |
| -------------------------------------------------------- | -------------------: | -----------------: | ----: | --------------: | -------------: |
| Before the migration (`343e5c91`)                        |                  371 |         347 to 456 | ×1.00 |             243 |          ×1.00 |
| After lots 1 to 4 (`b432af02`), with 0.0.1-alpha.9       |                  450 |         404 to 497 | ×1.21 |             302 |          ×1.24 |
| `main` (`8ccdeb2a`), with its 0.0.1-alpha.7              |                  579 |         558 to 596 | ×1.56 |               – |              – |
| Fully migrated (`d72660d0`), with 0.0.1-alpha.9          |                  530 |         451 to 573 | ×1.43 |             366 |          ×1.51 |
| The same, the encoder replaced by `JSON.stringify`       |                  489 |         444 to 536 | ×1.32 |             324 |          ×1.33 |
| The same, and a validation that accepts everything[^val] |                  436 |         402 to 468 | ×1.18 |             357 |          ×1.47 |

[^val]:
    7 rounds for the first median. With the log off this row is slower than the one above
    it, which cannot be: the difference is within the noise, so do not read the cost of the
    validation from it.

- The full migration costs about half as much again per frame. The first four lots account for
  about half of it, and the sessions with the code that adapts to them for the rest.
- The simulator changed for other reasons too between these commits, so the ratio is not that
  of the SDK alone.
- In a CPU profile of the migrated simulator, one run with the log on, the SDK takes 22 % of the
  time: 11 % in the sessions, 7 % in the validation, 4 % in the encoder. No function of it
  takes more than 1.5 %: no hot spot is left there.
- About half of that validation is asked by the simulator itself, which checks each request to
  log a warning before the session checks it again.

The bench advances its clock as fast as it can. At 530 µs, 200 stations that send one frame a
minute each take about 0.2 % of a core.

## Under load

`node scripts/benchmark-load.mjs [rounds] [section ...]` measures a CSMS that many stations use at
once ([#39](https://github.com/open-ocpp-stack/ocpp-ts/issues/39)). The CSMS has a process of
its own, and the stations are plain `ws` sockets in another one, over a loopback WebSocket. A CSMS
without the SDK, which answers with a fixed text and checks nothing, gives the cost of the
sockets alone. Measured on `1f8f7e9` (0.0.1-alpha.9), OCPP 1.6, default limits, on the machine of the
other tables, both processes sharing its 4 CPUs. Medians of 3 rounds for the memory and the
saturation, of 5 for the rest.

### Memory of a connection

2,000 stations, in KiB each:

| CSMS                     | Heap, Node.js 26 | RSS, Node.js 26 | Heap, Bun 1.5 | RSS, Bun 1.5 |
| ------------------------ | ---------------: | --------------: | ------------: | -----------: |
| Sockets alone, idle      |              2.8 |              11 |           0.1 |            1 |
| SDK, idle                |               30 |              44 |            18 |           20 |
| SDK, after 50 CALLs each |               30 |             192 |            19 |           27 |
| SDK, all closed          |              0.6 |             192 |           0.7 |           15 |

- A session takes about 27 KiB of heap on Node.js and 18 KiB on Bun, and CALLs do not make it
  grow: 10,000 stations would take about 300 MB of heap on Node.js. No part stands out in a heap snapshot: it is
  the functions and the scopes of the session, some 200 small functions.
- The RSS of Node.js follows the work done: V8 keeps the memory of the collected objects.
- After 10,000 reconnections of 500 stations, the heap is within 1.2 MiB of its start on
  Node.js and 0.2 MiB on Bun.
- A session that ended is collected once the application holds it no more. One kept in a map by
  identity keeps its 29 KiB.

### CALLs per second

MeterValues of five values, each station calling again once answered:

| CSMS                 | CALLs/s, Node.js 26 | CPU, µs per CALL | CALLs/s, Bun 1.5 | CPU, µs per CALL |
| -------------------- | ------------------: | ---------------: | ---------------: | ---------------: |
| Sockets alone, 1,000 |              33,100 |               26 |           38,307 |               14 |
| SDK, 100 stations    |               5,945 |              191 |           11,199 |               92 |
| SDK, 1,000 stations  |               6,042 |              189 |            9,608 |              108 |
| SDK, 4,000 stations  |               5,674 |              199 |            9,919 |              108 |

The number of stations barely changes the cost of a CALL. At a steady rate over 1,000 stations:

| CALLs per second | Core used, Node.js 26 | p50 / p99, ms | Core used, Bun 1.5 | p50 / p99, ms |
| ---------------: | --------------------: | ------------: | -----------------: | ------------: |
|              100 |                   7 % |     0.9 / 1.8 |                6 % |     0.6 / 1.9 |
|            1,000 |                  34 % |     0.6 / 2.3 |               26 % |     0.4 / 2.3 |
|            2,500 |                  78 % |     0.7 / 5.7 |               48 % |     0.4 / 2.2 |

A stream of [events](rpc.md#event-streams) that nothing reads costs 5 % more CPU per CALL on Node.js,
which is within the extremes of the rounds, and 2 % on Bun.

### Saturation

Each case left at most 2.7 MiB of heap once over, but the last, whose stations stay open. The peak is that
of the RSS over its start.

| Case                                                        | What the CSMS does, Node.js 26                                                                                           | Peak    | What differs on Bun 1.5                                         | Peak   |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------- | --------------------------------------------------------------- | ------ |
| One station sends 20,000 CALLs at once, handlers of 20 ms   | Answers 96, refuses 9,700 with a CALLERROR, and leaves 10,204 without an answer                                          | 104 MiB | Answers 64 and refuses the rest: none is left without an answer | 32 MiB |
| One station asks for 2,000 answers of 100 kB and reads none | Keeps at most the bounds of its queue, and drops the other replies. `writeTimeoutMs` would end the connection after 30 s | 105 MiB | Ends the connection, at `maxBufferedBytes`                      | 18 MiB |
| 10,000 CALLs to a station that never answers                | Refuses 9,935 as `queue-full`; the 65 others end at their deadline                                                       | 94 MiB  | The same                                                        | 38 MiB |
| 2,000 stations connect at once, without authentication      | Opens them all                                                                                                           | 139 MiB | The same                                                        | 51 MiB |

- The CALLs without an answer are the replies past the [bounds of the queue](rpc.md#bounds): the
  `queue-full` events count them all.
- During the first case, another station waits 1.8 ms at the 99th percentile on Node.js, and
  693 ms on Bun, which probably reads a whole burst before it goes back to the others. Nothing in the SDK
  limits the rate of the CALLs of a station.
- `maxConnections` has no default. The memory of a connection above gives one: the heap the
  process may take, divided by 30 KiB, with room for the work of the application.

## Leads measured and dropped

Tried on `4ec1c7c`, Node.js 26 and Bun 1.5. The SOAP codec was profiled and left as it is: its
time is in the XML parser.

| Lead                                                                | Effect         | Why it was dropped |
| ------------------------------------------------------------------- | -------------- | ------------------ |
| Indexed loops instead of `for…of` in the validation engine          | ×0.96 to ×1.03 | Within the noise   |
| Filling a preallocated array instead of `Array.from` in the encoder | ×0.98 to ×1.07 | No gain            |
| Defining an item only where the prototype has its index             | ×1.06 to ×1.38 | Slower             |

[adr4]: decisions/0004-in-house-json-schema-subset-engine.md
[adr5]: decisions/0005-versioned-ocpp-j-codec.md
[stepped]: https://github.com/shiv3/ocpp-cp-simulator/blob/main/scripts/bench/steppedAdvanceBench.ts
[s1817]: https://github.com/shiv3/ocpp-cp-simulator/pull/1817
[s1831]: https://github.com/shiv3/ocpp-cp-simulator/pull/1831
