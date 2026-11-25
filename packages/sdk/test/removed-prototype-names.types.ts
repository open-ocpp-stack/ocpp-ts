// The names of the M0 prototype are no longer exported: the version entry points
// and the generic payload types replace them.
import type * as root from "../src/index.js";
import type * as model from "../src/model/index.js";

export type RemovedFromModel = [
  // @ts-expect-error BootNotification16Request is gone from /model.
  model.BootNotification16Request,
  // @ts-expect-error BootNotification16Response is gone from /model.
  model.BootNotification16Response,
  // @ts-expect-error BootNotification2xRequest is gone from /model.
  model.BootNotification2xRequest,
  // @ts-expect-error BootNotification2xResponse is gone from /model.
  model.BootNotification2xResponse,
  // @ts-expect-error Reset16Request is gone from /model.
  model.Reset16Request,
  // @ts-expect-error Reset16Response is gone from /model.
  model.Reset16Response,
  // @ts-expect-error Reset2xRequest is gone from /model.
  model.Reset2xRequest<"2.1">,
  // @ts-expect-error Reset2xResponse is gone from /model.
  model.Reset2xResponse,
  // @ts-expect-error NotifyPeriodicEventStream is gone from /model.
  model.NotifyPeriodicEventStream,
  // @ts-expect-error EndpointConfig is gone from /model.
  model.EndpointConfig,
  // @ts-expect-error prototypeActions is gone from /model.
  typeof model.prototypeActions,
];
export type RemovedFromRoot = [
  // @ts-expect-error BootNotification16Request is gone from the root.
  root.BootNotification16Request,
  // @ts-expect-error BootNotification16Response is gone from the root.
  root.BootNotification16Response,
  // @ts-expect-error BootNotification2xRequest is gone from the root.
  root.BootNotification2xRequest,
  // @ts-expect-error BootNotification2xResponse is gone from the root.
  root.BootNotification2xResponse,
  // @ts-expect-error Reset16Request is gone from the root.
  root.Reset16Request,
  // @ts-expect-error Reset16Response is gone from the root.
  root.Reset16Response,
  // @ts-expect-error Reset2xRequest is gone from the root.
  root.Reset2xRequest<"2.1">,
  // @ts-expect-error Reset2xResponse is gone from the root.
  root.Reset2xResponse,
  // @ts-expect-error NotifyPeriodicEventStream is gone from the root.
  root.NotifyPeriodicEventStream,
  // @ts-expect-error EndpointConfig is gone from the root.
  root.EndpointConfig,
  // @ts-expect-error prototypeActions is gone from the root.
  typeof root.prototypeActions,
];
