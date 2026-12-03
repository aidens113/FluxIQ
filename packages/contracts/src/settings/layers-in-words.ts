// Who sets a value at each layer, in plain words, for the messages a person reads.

import type { SettingLayer } from "./definition.ts";

const WHO: Readonly<Record<SettingLayer, string>> = Object.freeze({
  default: "Core's default",
  server: "the server's settings file",
  workspace: "the panel",
  project: "the panel",
  client: "a client",
  fluxnode: "a FluxNode",
  run: "a run"
});

/** The layers above Core's default as one phrase, each name once: "the server's settings file or the panel". */
export function settingLayersInWords(layers: readonly SettingLayer[]): string {
  const names = [...new Set(layers.filter((layer) => layer !== "default").map((layer) => WHO[layer]))];
  if (names.length === 0) return WHO.default;
  return names.length === 1 ? (names[0] as string) : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1] as string}`;
}
