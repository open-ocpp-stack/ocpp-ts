// Settings of the property tests: reproducible by default, replayed through
// environment variables. The run count is the only bound of a property: with a
// fast-check time limit, a run stopped by the clock would pass without having
// looked at its instances.
import * as fc from "fast-check";
import { expect } from "vite-plus/test";

const DEFAULT_SEED = 97;

/**
 * Vitest timeout of one test of the property test files, in milliseconds: the
 * default of 5 s is too close on a slow runner. It fails the test and never
 * shortens a run.
 */
export const PROPERTY_TEST_TIMEOUT = 60_000;

/** What fast-check needs to run, or replay, one property. */
export interface PropertySettings {
  readonly seed: number;
  /** Set to replay one counterexample. It belongs to a single property: select its test with `-t`. */
  readonly path?: string;
  /** Overrides the default run count of every property. */
  readonly numRuns?: number;
}

type Environment = Readonly<Record<string, string | undefined>>;

function read(environment: Environment, name: string, shape: RegExp): string | undefined {
  const value = environment[name];
  if (value !== undefined && !shape.test(value)) {
    throw new Error(`${name} is malformed: ${JSON.stringify(value)} does not match ${shape}`);
  }
  return value;
}

function readInteger(
  environment: Environment,
  name: string,
  minimum: number,
  maximum: number,
): number | undefined {
  const text = read(environment, name, /^-?\d+$/);
  if (text === undefined) return undefined;
  const value = Number(text);
  if (value < minimum || value > maximum) {
    throw new Error(`${name} is out of range: ${text} is not in [${minimum}, ${maximum}]`);
  }
  return value;
}

/** Reads the settings; throws on a malformed variable instead of ignoring it. */
export function propertySettings(environment: Environment = process.env): PropertySettings {
  // fast-check rescales a seed outside the 32-bit range, which would report another one.
  const seed = readInteger(environment, "OCPP_TS_PROPERTY_SEED", -(2 ** 31), 2 ** 31 - 1);
  const numRuns = readInteger(environment, "OCPP_TS_PROPERTY_RUNS", 1, 10_000_000);
  const path = read(environment, "OCPP_TS_PROPERTY_PATH", /^\d+(?::\d+)*$/);
  if (path !== undefined && seed === undefined) {
    throw new Error("OCPP_TS_PROPERTY_PATH needs the OCPP_TS_PROPERTY_SEED it was reported with");
  }
  return {
    seed: seed ?? DEFAULT_SEED,
    ...(path === undefined ? {} : { path }),
    ...(numRuns === undefined ? {} : { numRuns }),
  };
}

/** A replay runs a few instances on purpose, so it cannot cover everything. */
export function isReplay(settings: PropertySettings): boolean {
  return settings.path !== undefined || settings.numRuns !== undefined;
}

/**
 * Checks a property and reports a failure with its seed, its path, its shrunk
 * counterexample, the error of the property and the command that replays it.
 * Await it: a property that is not awaited fails after its test.
 */
export async function assertProperty<T>(
  property: fc.Property<T>,
  defaultRuns: number,
  settings: PropertySettings = propertySettings(),
): Promise<void> {
  // The details reach a plugin only, and `report` replaces fast-check's own reporter.
  await fc.assert(property, {
    numRuns: defaultRuns,
    ...settings,
    noDefaultPlugins: true,
    plugins: [() => ({ onAllRunsComplete: report })],
  });
}

function outcome<T>(details: fc.RunDetails<T>): string {
  if (details.counterexamplePath === null) {
    return `Property not checked: ${details.numRuns} runs, ${details.numSkips} skipped`;
  }
  return (
    `Property failed after ${details.numRuns} tests\n` +
    `{ seed: ${details.seed}, path: "${details.counterexamplePath}" }\n` +
    `Counterexample: ${fc.stringify(details.counterexample)}\n` +
    `Shrunk ${details.numShrinks} time(s)`
  );
}

function report<T>(details: fc.RunDetails<T>): void {
  if (!details.failed) return;
  const { currentTestName = "", testPath = "" } = expect.getState();
  // `-t` is a pattern: the test's own name, unique in its file, selects it alone.
  const name = currentTestName.split(" > ").at(-1);
  // The message has the error without its stack. The cause keeps it, with the
  // diff Vitest prints.
  throw new Error(
    `${name}\n${outcome(details)}\n\nGot ${String(details.errorInstance)}\n\nReplay:\n` +
      `OCPP_TS_PROPERTY_SEED=${details.seed} OCPP_TS_PROPERTY_PATH=${details.counterexamplePath} ` +
      `mise exec -- bun run test ${testPath.slice(testPath.lastIndexOf("/packages/") + 1)} -t "${name}"`,
    { cause: details.errorInstance },
  );
}
