/** One value a config's `settings` block writes, by its setting path (`server.gateway.host`). */
export type WrittenSetting = { path: string; value: unknown };

/**
 * The values a `settings` block writes, by setting path. Core reads a setting
 * written nested (`{ "server": { "profile": ... } }`) or named with dots
 * (`{ "server.profile": ... }`), or a mix, so both spellings give the same
 * path here. Plain objects are walked and every other value (a list, text, a
 * number) ends its path; an empty object writes nothing.
 */
export function writtenSettings(settings: Readonly<Record<string, unknown>>): WrittenSetting[] {
  const written: WrittenSetting[] = [];
  const walk = (node: Readonly<Record<string, unknown>>, prefix: readonly string[]): void => {
    for (const [name, value] of Object.entries(node)) {
      const segments = [...prefix, ...name.split(".")];
      if (typeof value === "object" && value !== null && !Array.isArray(value)) walk(value as Record<string, unknown>, segments);
      else written.push({ path: segments.join("."), value });
    }
  };
  walk(settings, []);
  return written;
}
