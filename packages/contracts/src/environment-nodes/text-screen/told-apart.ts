/** How many letters and digits a value has to have to be told apart from ordinary words, with a digit among them and with none. */
const LEAST = { withDigit: 4, withNone: 8 };

/**
 * Whether a secret is long and particular enough that a text repeating it can only be repeating it. A short or ordinary
 * one (`on`, `12`, `Adult`) stands in every text that has nothing to do with it, so finding it says nothing, and
 * withholding it would show where it stands.
 */
export function environmentValueToldApart(value: string): boolean {
  const normalised = value.normalize("NFKC");
  const letters = normalised.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  return letters >= (/\p{N}/u.test(normalised) ? LEAST.withDigit : LEAST.withNone);
}
