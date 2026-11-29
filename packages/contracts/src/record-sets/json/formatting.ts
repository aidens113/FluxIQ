/** Trusted formatting adapters for historical digests; defaults retain ordinary JSON/canonical source encoding. */
export type AutomationStudioRecordJsonFormatting = {
  compareKeys?: ((left: string, right: string) => number) | undefined;
  /** Historical stable-json spells undefined as null and preserves array holes/enumerable object fields. Never validation. */
  legacyStable?: true;
};
