---
"@open-ocpp-stack/ocpp-ts": patch
---

A `rename-property` compatibility rule runs only on the property that strict validation finds one too many, or onto the new name that it finds missing. It no longer renames a valid property beside them. Diagnostics and `compatibility` events still name neither property.
