---
"@open-ocpp-stack/ocpp-ts": patch
---

A 401 from `bunServerAdapter` carries `WWW-Authenticate: Basic realm="OCPP"`, as one from `wsServerAdapter` does: RFC 9110 §15.5.2 requires a challenge on every 401. Other statuses still carry none.
