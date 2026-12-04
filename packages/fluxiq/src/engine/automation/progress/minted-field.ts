/** A row field minted per read rather than part of the row: it starts with `$`, or names a handle or an evidence reference. */
const MINTED_FIELD = /^\$|handle|evidence/iu;

/** Whether a row's field is minted afresh each time the row is read, so a row read again is still the row it was without it. */
export function automationStudioRowFieldIsMinted(field: string): boolean {
  return MINTED_FIELD.test(field);
}
