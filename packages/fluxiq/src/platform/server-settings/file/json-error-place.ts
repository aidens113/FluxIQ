/**
 * Where the JSON went wrong, " (line 3, column 5)", or nothing. V8 says the place in some messages
 * and quotes the file's own text in others; only the place is kept.
 */
export function jsonErrorPlace(error: unknown): string {
  const place = /\(line (\d+) column (\d+)\)/u.exec(error instanceof Error ? error.message : "");
  return place === null ? "" : ` (line ${place[1]}, column ${place[2]})`;
}
