/** One of the conditions the read was asked to apply, in the order the call gave them, and what it read on the rows it kept. */
export type EnvironmentDataCondition = {
  /** The key of the column it tested, where it tested one. */
  column?: string;
  /** A few of the values it read on the rows the read kept. */
  keptValues?: readonly string[];
};
