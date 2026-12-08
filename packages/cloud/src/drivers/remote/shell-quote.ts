/**
 * One word for a POSIX shell, single-quoted so nothing in it is ever
 * reinterpreted: a quote inside is closed, escaped and reopened.
 */
export function shellQuote(word: string): string {
  return `'${word.replace(/'/gu, "'\\''")}'`;
}
