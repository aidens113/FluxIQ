// The words a run's events carry, cut the way a person reads them: no control characters, bounded, and ids
// that match the contracts' id shape.

const NO_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;
const ID_UNSAFE = /[^A-Za-z0-9._:-]/gu;
export const FLUXNODE_MOST_LABEL = 200;
export const FLUXNODE_MOST_PERSON_TEXT = 4000;

/** `text` without control characters, trimmed and cut to `most` characters; `undefined` when nothing is left. */
export function fluxNodeEventText(text: string | undefined, most: number): string | undefined {
  const clean = (text ?? "").replace(NO_CONTROL, " ").trim();
  return clean ? [...clean].slice(0, most).join("") : undefined;
}

/** `id` as a contracts id (1 to 128 safe characters); `undefined` when nothing is left. */
export function fluxNodeEventId(id: string | undefined): string | undefined {
  return (id ?? "").replace(ID_UNSAFE, "_").slice(0, 128) || undefined;
}
