/** How much of what the read covers its rows hold. */
export type EnvironmentDataCoverage = {
  /** True when the rows hold everything this read covers (a read of one part of a longer list is complete when it has that part). */
  complete: boolean;
  /** The list goes on past what this read covers. */
  more?: boolean;
  /** Why it is not complete: a short code, never environment text. */
  reason?: string;
};
