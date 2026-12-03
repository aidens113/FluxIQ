import path from "node:path";

/** The settings file a host was given, absolute, and what named it: the flag, or the variable. */
export type ServerSettingsFileNamed = { readonly path: string; readonly namedBy: "--settings" | "FLUXIQ_SETTINGS_FILE" };

/**
 * The settings file the `--settings` flag names or, without one, `FLUXIQ_SETTINGS_FILE` does;
 * `undefined` when neither is given. It is never searched for, so a stray file changes nothing.
 */
export function serverSettingsFileNamed(input: { flag?: string | undefined; env: Readonly<Record<string, string | undefined>> }): ServerSettingsFileNamed | undefined {
  const flag = input.flag?.trim();
  if (flag) return { path: path.resolve(flag), namedBy: "--settings" };
  const variable = input.env["FLUXIQ_SETTINGS_FILE"]?.trim();
  return variable ? { path: path.resolve(variable), namedBy: "FLUXIQ_SETTINGS_FILE" } : undefined;
}
