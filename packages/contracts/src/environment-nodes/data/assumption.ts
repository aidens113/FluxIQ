/** A name in the call that named no column as written, and the column it was read as. An assumption, said as one. */
export type EnvironmentDataAssumption = {
  /** Where it was written: a dotted path from the action's parameters. */
  path: string;
  written: string;
  /** The key of the column it was read as. */
  column: string;
  /** `spelling`: the same name with other casing or separators. `nearest`: the closest name, a guess. */
  how: "spelling" | "nearest";
  /** How alike the two names are, from 0 to 1. */
  score: number;
};
