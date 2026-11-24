/** OCPP-J versions the wire tests run against, in edition order. */
export const versions = ["1.2", "1.5", "1.6", "2.0.1", "2.1"] as const;
/** The versions that follow OCPP-J 1.6: 1.2 and 1.5 by derivation (ADR 0008). */
export const legacy = ["1.2", "1.5", "1.6"] as const;
/** The 2.x versions. */
export const modern = ["2.0.1", "2.1"] as const;
