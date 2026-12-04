/** A value as JSON text with object keys sorted at every depth, so equal values read equal, however deep they go. */
export function environmentCanonicalText(value: unknown): string {
  const text: string[] = [];
  const open: Writing[] = [];
  write(value, text, open);
  for (let last = open.at(-1); last !== undefined; last = open.at(-1)) {
    const next = last.items[last.at];
    if (next === undefined) {
      text.push(last.end);
      open.pop();
      continue;
    }
    text.push(last.at === 0 ? next.before : `,${next.before}`);
    last.at += 1;
    write(next.value, text, open);
  }
  return text.join("");
}

/** A list or record being written: its items in order, how many were begun, and what closes it. */
type Writing = { readonly items: readonly { readonly before: string; readonly value: unknown }[]; readonly end: string; at: number };

/** Writes a plain value whole; begins a list or a record, whose items are written after it. What JSON has no text for reads as null. */
function write(value: unknown, text: string[], open: Writing[]): void {
  if (Array.isArray(value)) {
    text.push("[");
    open.push({ items: Array.from(value, (item: unknown) => ({ before: "", value: item })), end: "]", at: 0 });
    return;
  }
  if (typeof value !== "object" || value === null) {
    text.push(JSON.stringify(value) ?? "null");
    return;
  }
  const record = value as Readonly<Record<string, unknown>>;
  const names = Object.keys(record).filter((name) => record[name] !== undefined).sort();
  text.push("{");
  open.push({ items: names.map((name) => ({ before: `${JSON.stringify(name)}:`, value: record[name] })), end: "}", at: 0 });
}
