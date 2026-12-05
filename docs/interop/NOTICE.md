# Interoperability source notices

The recorded traces use sample data from the
[ocpp-interop 1.6 baseline fixture](https://github.com/otfabric/ocpp-interop/blob/07f33a0c8a3d944a041a90cfc9a2889fafa5485a/fixtures/v16/baseline/fixture.json).
It is MIT-licensed, copyright 2026 OT Fabric. The pinned images include their own
component licenses under `/licenses/`. Their upstream Mobility House and
lorenzodonini adapters use MIT libraries. The Mobility House image carries
OCA schemas under CC BY-ND 4.0. See the release's
[third-party notices](https://github.com/otfabric/ocpp-interop/blob/07f33a0c8a3d944a041a90cfc9a2889fafa5485a/THIRD_PARTY_NOTICES.md).

The referenced OCPP CP Simulator tests and fixtures are from the repository
with the
[Apache-2.0 license](https://github.com/shiv3/ocpp-cp-simulator/blob/0b96e7d482922f85367e4f1e364bd2f45931a836/LICENSE).
Separately, the simulator's
[OCA schema notice](https://github.com/shiv3/ocpp-cp-simulator/blob/0b96e7d482922f85367e4f1e364bd2f45931a836/packages/ocpp/vendor/ocpp-schemas/NOTICE)
attributes its vendored schemas to Open Charge Alliance under CC BY-ND 4.0.
The inventory links to upstream paths for review.
The [#112 comparison](../ocpp-j-codec.md#upstream-simulator-regressions-112) names
upstream tests at commits
[`c77e17f9`](https://github.com/shiv3/ocpp-cp-simulator/tree/c77e17f9e422f4e13f11d4c6d2c036a320f34776)
and
[`a8cb9066`](https://github.com/shiv3/ocpp-cp-simulator/tree/a8cb90661a2226b2d866b4328f9b4e9284e09f1e)
of the same repository; it copies none of their code.

## ocpp-interop license

```text
MIT License

Copyright (c) 2026 OT Fabric

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
