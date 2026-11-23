// Verdict comparison between the in-house engine and the reference.

/** The part of an engine issue or Ajv error the comparison reads. */
export interface Issue {
  readonly instancePath: string;
  readonly keyword: string;
  readonly params: Readonly<Record<string, unknown>>;
}

/** Returns the issues of an instance, `[]` when it is valid. */
export type Validator = (instance: unknown) => readonly Issue[];

/** One issue of the refusing side, with the instance value it points at. */
export interface Objection extends Issue {
  readonly value: unknown;
}

/** One instance on which the validators disagree: only `accepts` finds it valid. */
export interface Disagreement {
  readonly accepts: "ajv" | "engine";
  readonly instance: unknown;
  readonly objections: readonly Objection[];
}

export interface Explanation {
  readonly keyword: string;
  readonly accepts: Disagreement["accepts"];
  readonly matches: (objection: Objection) => boolean;
}

function valueAt(instance: unknown, pointer: string): unknown {
  let value = instance;
  for (const token of pointer.split("/").slice(1)) {
    const key = token.replaceAll("~1", "/").replaceAll("~0", "~");
    value = (value as Readonly<Record<string, unknown>>)[key];
  }
  return value;
}

/** Compares the valid or invalid verdict only; diagnostics may differ. */
export function disagreement(
  instance: unknown,
  engineIssues: readonly Issue[],
  ajvIssues: readonly Issue[],
): Disagreement | undefined {
  if ((engineIssues.length === 0) === (ajvIssues.length === 0)) return undefined;
  const [accepts, issues] =
    engineIssues.length === 0 ? (["engine", ajvIssues] as const) : (["ajv", engineIssues] as const);
  return {
    accepts,
    instance,
    objections: issues.map((issue) => ({
      instancePath: issue.instancePath,
      keyword: issue.keyword,
      params: issue.params,
      value: valueAt(instance, issue.instancePath),
    })),
  };
}

/** The explanations that cover one objection; none makes its disagreement unexplained. */
export const explanationsOf = <E extends Explanation>(
  accepts: Disagreement["accepts"],
  objection: Objection,
  explanations: readonly E[],
): readonly E[] =>
  explanations.filter(
    (entry) =>
      entry.accepts === accepts && entry.keyword === objection.keyword && entry.matches(objection),
  );

/** A one-line reproduction of an unexplained disagreement. */
export const describeDisagreement = (
  { accepts, instance }: Disagreement,
  objections: readonly Objection[],
): string =>
  `only ${accepts} accepts ${JSON.stringify(instance)}: ` +
  objections
    .map(
      ({ keyword, instancePath, value }) =>
        `${keyword} at ${JSON.stringify(instancePath)} on ${JSON.stringify(value)}`,
    )
    .join(", ");
