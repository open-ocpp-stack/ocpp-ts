// Sessions for the tests: with a transport of their own, or in pairs.
import { createCsms, createStation, defineOffer } from "../src/index.js";
import type { IdGenerator, Result, Role, Transport, TransportListener } from "../src/index.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { openSession } from "../src/rpc/session.js";
import type { OfferInternals } from "../src/rpc/session.js";
import { connectMemory } from "../src/transports/memory.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { schemas as schemas21 } from "../src/validation/v21.js";

export const offer16 = defineOffer({ version: "1.6", binding: "json", schemas: schemas16 });
export const offer201 = defineOffer({ version: "2.0.1", binding: "json", schemas: schemas201 });
export const offer21 = defineOffer({ version: "2.1", binding: "json", schemas: schemas21 });

const internals = {
  "1.6": offerInternals(offer16),
  "2.0.1": offerInternals(offer201),
  "2.1": offerInternals(offer21),
};

/** Ids "1", "2"… for the tests that name them in the frames they send. */
export function countingIds(): IdGenerator {
  let last = 0;
  return { next: () => String(++last) };
}

export function unwrap<T>(result: Result<T, unknown>): T {
  if (!result.ok) throw new Error(`Expected a success: ${JSON.stringify(result.error)}`);
  return result.value;
}

export const connect16 = () =>
  unwrap(connectMemory(createStation({ offers: [offer16] }), createCsms({ offers: [offer16] })));

export const connect21 = () =>
  unwrap(connectMemory(createStation({ offers: [offer21] }), createCsms({ offers: [offer21] })));

/** A session over a transport that `write` stands for, and what that transport calls. */
export function openPeer<V extends keyof typeof internals, R extends Role>(
  version: V,
  role: R,
  write: Transport["write"],
) {
  let listener!: TransportListener;
  const session = openSession({
    offer: internals[version] as unknown as OfferInternals<V>,
    binding: "json",
    role,
    ids: countingIds(),
    identity: "station",
    transport: {
      write,
      subscribe: (subscribed) => {
        listener = subscribed;
      },
      close: () => {},
    },
  });
  return { session, listener };
}
