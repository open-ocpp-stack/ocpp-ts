// The key a CSMS keeps the state of one station under, whatever its transport:
// the WebSocket listener and the memory link both use it.
import type { Version } from "../model/index.js";

/**
 * The key under which the CSMS tells the connections of one station apart: its
 * duplicate claims, histories and orphans. On a 2.x version, always the
 * identity in ASCII lowercase: from 2.0.1, an identifierString "is a
 * case-insensitive dataType" (P2-201 §2.1.4, P2-21 §2.1.4). Any other version
 * gives no case rule, so `identityCase` decides there (implementation policy):
 * `"insensitive"` (the default) folds it as on 2.x, so that one listener on 1.6
 * and 2.x keys an identity alike whatever the version of each connection, and
 * `"sensitive"` keeps it as received. Only ASCII letters fold: no Unicode case
 * mapping aliases two identities, such as U+212A KELVIN SIGN, which 1.6
 * accepts, and "k".
 */
export function identityKey(
  identity: string,
  version: Version,
  identityCase: "insensitive" | "sensitive" = "insensitive",
): string {
  if (identityCase === "sensitive" && !version.startsWith("2.")) return identity;
  return identity.replace(/[A-Z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32));
}
