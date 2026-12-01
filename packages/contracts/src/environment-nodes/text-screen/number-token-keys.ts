const PLAIN = /^[0-9]+(?:\.[0-9]+)?$/;
const COMMA_THOUSANDS = /^[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?$/;
const DOT_THOUSANDS = /^[0-9]{1,3}(?:\.[0-9]{3})+(?:,[0-9]+)?$/;
const COMMA_DECIMAL = /^[0-9]+,[0-9]+$/;

/** The key a number has, whatever its spelling: the same number gives the same key. The sign is not part of it. */
export function numberKey(value: number): string {
  return `n:${String(Math.abs(value))}`;
}

/**
 * The keys of a spelling of a number such as `4821`, `4821.00`, `4,821`, `4.821,50` or `4,5`, one for each way it can be
 * read (a comma may mark thousands or a decimal point, and a dot likewise). Empty when the spelling reads as no number,
 * such as `1.2.3`, which is then taken as separate numbers.
 */
export function numberTokenKeys(spelling: string): readonly string[] {
  const values: number[] = [];
  if (PLAIN.test(spelling)) values.push(Number(spelling));
  if (COMMA_THOUSANDS.test(spelling)) values.push(Number(spelling.replace(/,/g, "")));
  if (DOT_THOUSANDS.test(spelling)) values.push(Number(spelling.replace(/\./g, "").replace(",", ".")));
  if (COMMA_DECIMAL.test(spelling)) values.push(Number(spelling.replace(",", ".")));
  return [...new Set(values.filter((value) => Number.isFinite(value)).map(numberKey))];
}
