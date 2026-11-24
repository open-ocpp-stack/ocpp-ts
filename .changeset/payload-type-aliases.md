---
"@open-ocpp-stack/ocpp-ts": minor
---

Breaking: the generated payload types are type aliases instead of interfaces, so `encodeFrame` takes a generated payload without a spread. Module augmentation of these types no longer compiles; `interface MyRequest extends AuthorizeRequest` still does. Nothing changes at run time.
