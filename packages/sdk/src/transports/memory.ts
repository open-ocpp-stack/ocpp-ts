import type { JsonProfile, Role } from "../model/index.js";
import { bindSession } from "../rpc/session.js";
import type { Session } from "../rpc/index.js";

type Receiver = (raw: string) => void;

type Offer<V extends JsonProfile["version"]> = { readonly version: V; readonly binding: "json" };

export function connectMemory<const V extends JsonProfile["version"]>(
  cpOffer: Offer<V>,
  csmsOffer: Offer<NoInfer<V>>,
): {
  readonly cp: Session<V, "json", "cp">;
  readonly csms: Session<V, "json", "csms">;
} {
  if (
    cpOffer.binding !== "json" ||
    csmsOffer.binding !== "json" ||
    cpOffer.version !== csmsOffer.version ||
    !["1.6", "2.0.1", "2.1"].includes(cpOffer.version)
  ) {
    throw new TypeError("In-memory endpoints must agree on a supported JSON profile");
  }

  const receivers = new Map<Role, Receiver>();
  const bind = <R extends Role>(role: R, peer: Role): Session<V, "json", R> =>
    bindSession(
      cpOffer.version,
      role,
      async (raw) => {
        const receiver = receivers.get(peer);
        if (!receiver) throw new Error("The peer is not connected");
        await Promise.resolve();
        receiver(raw);
      },
      (receiver) => {
        receivers.set(role, receiver);
      },
    );

  return Object.freeze({ cp: bind("cp", "csms"), csms: bind("csms", "cp") });
}
