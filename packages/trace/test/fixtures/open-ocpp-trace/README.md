# Open OCPP Trace conformance corpus

The schema and the reference traces of
[open-ocpp-trace/specification](https://github.com/open-ocpp-trace/specification)
at `c9c2499d821f6d5f7d5981da86b50d225c1d9ef8`, byte for byte, under its
[Apache-2.0 license](LICENSE). `corpus.test.ts` checks each file against
`manifest.sha256`, and lists the traces from it.

To move to another commit, copy the same files from it, write
`manifest.sha256` again (`sha256sum`, sorted by path) and change the commit above.
