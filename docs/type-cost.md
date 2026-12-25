# Compile cost of the types

What the declarations of the packages cost the compiler of an application
([#164](https://github.com/open-ocpp-stack/ocpp-ts/issues/164)). After a build:

```sh
mise exec -- node scripts/measure-types.mjs [runs]
```

It packs both packages, installs them in a clean project, and compiles each scenario of
`scripts/fixtures/type-cost` alone with TypeScript 7 and 6 (3 counted runs by default).
It fails if a scenario does not compile. `empty` imports nothing: it is the cost of the
standard library, to subtract from the others.

## Reading a regression

The measure is run by hand, before and after a change of the public types, and CI has no
threshold: a rise can be the price of a check worth having, and a limit would only say
that a number moved.

- Compare the **types** and the **instantiations**. They are the same on every run and
  every machine, for one version of the compiler.
- The memory and the times depend on the machine: compare them from two runs on the same
  one, and only past the ranges printed.
- Give the two tables in the pull request when the instantiations of a scenario rise by
  more than 10 %, with the reason. Update the baseline below in the same pull request.

## Baseline

Measured on 2026-12-25, with the types of
[#408](https://github.com/open-ocpp-stack/ocpp-ts/pull/408): SDK 0.0.1-alpha.4, Node.js 26.15.1, linux x64, 4 × Intel(R) Xeon(R) Processor @ 2.10GHz, 2 runs. An application costs
about 0.1 s more than an empty file with TypeScript 7, and about 0.6 s more with TypeScript 6.

Before #408, on `cbc3001`, `single-version` had 134,786 instantiations with TypeScript 7
and `import-rpc` 101,113. The exported types for functions around a session account for
the difference; the times did not move.

### TypeScript 7.1.2

| Scenario         |  Types | Instantiations | Memory (MB) |        Check (s) |        Total (s) |
| ---------------- | -----: | -------------: | ----------: | ---------------: | ---------------: |
| `empty`          | 28,646 |         27,168 |          35 | 0.12 (0.12–0.12) | 0.16 (0.15–0.16) |
| `import-rpc`     | 42,533 |        115,045 |          47 | 0.21 (0.17–0.24) | 0.26 (0.22–0.30) |
| `model`          | 34,136 |         44,328 |          41 | 0.14 (0.13–0.15) | 0.18 (0.18–0.19) |
| `validation`     | 36,850 |         58,295 |          43 | 0.13 (0.13–0.14) | 0.18 (0.18–0.19) |
| `single-version` | 45,266 |        146,404 |          48 | 0.18 (0.18–0.18) | 0.23 (0.23–0.24) |
| `multi-version`  | 45,196 |        146,348 |          48 | 0.17 (0.16–0.18) | 0.22 (0.21–0.23) |
| `extensions`     | 44,774 |        137,833 |          48 | 0.18 (0.18–0.19) | 0.24 (0.24–0.24) |
| `websocket`      | 44,853 |        136,614 |          48 | 0.18 (0.17–0.18) | 0.23 (0.22–0.23) |
| `soap`           | 47,357 |        152,418 |          49 | 0.19 (0.18–0.19) | 0.24 (0.24–0.24) |

### TypeScript 6.0.3

| Scenario         |  Types | Instantiations | Memory (MB) |        Check (s) |        Total (s) |
| ---------------- | -----: | -------------: | ----------: | ---------------: | ---------------: |
| `empty`          | 28,331 |         27,146 |         111 | 0.71 (0.69–0.73) | 0.98 (0.96–1.01) |
| `import-rpc`     | 41,844 |        115,075 |         166 | 1.10 (1.06–1.14) | 1.43 (1.36–1.49) |
| `model`          | 33,630 |         44,306 |         132 | 0.88 (0.79–0.96) | 1.18 (1.09–1.26) |
| `validation`     | 36,325 |         58,283 |         131 | 0.91 (0.90–0.91) | 1.21 (1.20–1.22) |
| `single-version` | 44,489 |        146,386 |         167 | 1.24 (1.24–1.24) | 1.60 (1.59–1.61) |
| `multi-version`  | 44,415 |        146,298 |         160 | 1.19 (1.18–1.19) | 1.52 (1.52–1.53) |
| `extensions`     | 44,014 |        137,850 |         170 | 1.19 (1.18–1.20) | 1.50 (1.50–1.51) |
| `websocket`      | 44,090 |        136,631 |         152 | 1.16 (1.12–1.19) | 1.49 (1.47–1.51) |
| `soap`           | 46,502 |        152,437 |         160 | 1.22 (1.18–1.26) | 1.56 (1.53–1.60) |
