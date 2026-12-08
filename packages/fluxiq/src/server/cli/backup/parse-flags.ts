/** How one flag is read: followed by a value, or on its own. */
export type FlagKind = "value" | "switch";

/** Flags read, by name without the leading dashes: a value's text, or `true` for a switch given. */
export type ParsedFlags = Record<string, string | true>;

/**
 * Reads `--name value`, `--name=value` and `--switch` for exactly the flags
 * `kinds` names. Refuses an unknown flag, a positional argument, a flag given
 * twice and a value flag with no value. A refusal names what was wrong.
 */
export function parseFlags(argv: readonly string[], kinds: Readonly<Record<string, FlagKind>>): { ok: true; flags: ParsedFlags } | { ok: false; error: string } {
  const flags: ParsedFlags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (!argument.startsWith("--")) return { ok: false, error: `Unexpected argument: ${argument}` };
    const equals = argument.indexOf("=");
    const name = (equals === -1 ? argument : argument.slice(0, equals)).replace(/^--/u, "");
    const kind = Object.hasOwn(kinds, name) ? kinds[name] : undefined;
    if (kind === undefined) return { ok: false, error: `Unknown argument: ${argument}` };
    if (Object.hasOwn(flags, name)) return { ok: false, error: `--${name} may be given once.` };
    if (kind === "switch") {
      if (equals !== -1) return { ok: false, error: `--${name} takes no value.` };
      flags[name] = true;
      continue;
    }
    const value = equals === -1 ? argv[(index += 1)] : argument.slice(equals + 1);
    if (value === undefined || value.trim() === "" || value.startsWith("--")) return { ok: false, error: `--${name} needs a value.` };
    flags[name] = value;
  }
  return { ok: true, flags };
}
