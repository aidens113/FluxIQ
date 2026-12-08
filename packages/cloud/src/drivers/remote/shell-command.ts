import { shellQuote } from "./shell-quote.ts";

/**
 * One command line for the remote host's shell: each word single-quoted, so
 * no word is ever reinterpreted, joined by spaces. `cd` into a folder and
 * variables for the program are written before it as words of their own.
 */
export function shellCommand(words: readonly string[], options: { cwd?: string; env?: Readonly<Record<string, string>> } = {}): string {
  const variables = Object.entries(options.env ?? {}).map(([name, value]) => {
    if (!/^[A-Z_][A-Z0-9_]*$/u.test(name)) throw new Error(`${name} is not an environment variable name.`);
    return `${name}=${shellQuote(value)}`;
  });
  const command = [...(variables.length === 0 ? [] : ["env", ...variables]), ...words.map(shellQuote)].join(" ");
  return options.cwd === undefined ? command : `cd ${shellQuote(options.cwd)} && ${command}`;
}
