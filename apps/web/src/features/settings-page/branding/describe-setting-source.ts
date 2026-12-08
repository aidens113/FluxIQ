/** Where a setting's value came from, in words: Core's default, the self-hoster's settings file (named when it is), or this workspace. */
export function describeSettingSource(setBy: string, from?: string): string {
  if (setBy === "workspace") return "set for this workspace";
  if (setBy === "server") return from === undefined ? "set in the settings file" : `set in the settings file (${from})`;
  return "the default";
}
