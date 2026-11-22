---
"@open-ocpp-stack/ocpp-ts": minor
---

`encodeFrame` refuses, as `invalid-payload` with the JSON pointer of the value, a frame carrying a value JSON would drop or rewrite: `undefined` properties or array elements, non-finite numbers, functions, symbols, bigints, cycles, and objects that are not plain (`Date`, `Map`, class instances, boxed primitives, objects with a `toJSON` method). Such payloads were silently rewritten before. Sessions throw a `TypeError` carrying the refusal message when they encode one: `call` resolves with a `transport` failure, and a handler response holding one is answered with an `InternalError` CALLERROR.
