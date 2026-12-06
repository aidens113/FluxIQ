import type { SettingLayer } from "fluxiq/settings";
import type { EngineSettingItem } from "./types";

const RESTART_NOTE = "Restart the server to apply file changes.";

/** Plain-language label for the layer that decided a setting's effective value. */
export function settingLayerLabel(layer: SettingLayer, from?: string): string {
  switch (layer) {
    case "default":
      return "Core's default";
    case "server":
      return from ? `this server's settings file (${from})` : "this server's settings file";
    case "workspace":
      return "this workspace";
    case "project":
      return "this project";
    case "client":
      return "a client";
    case "fluxnode":
      return "a FluxNode";
    case "run":
      return "a run";
  }
}

/** Human-readable rendering of one setting value. */
export function settingValueText(value: unknown, derivedDefault?: string): string {
  if (value === undefined) return derivedDefault ?? "Not set";
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (typeof value === "number" || typeof value === "string") return String(value);
  return JSON.stringify(value);
}

/**
 * Note shown beside any setting that has a value in the server's settings file: states the file
 * source (`from`), whether a workspace or project layer overrides it, and that a server restart
 * is required to apply file edits.
 */
export function settingFileNote(item: EngineSettingItem): string | undefined {
  if (item.serverValue === undefined) return undefined;
  const source = item.serverFrom ?? item.from ?? "the server's settings file";
  if (item.setBy === "server") {
    return `From ${source}. ${RESTART_NOTE}`;
  }
  const fileText = settingValueText(item.serverValue);
  const activeText = settingValueText(item.value, item.derivedDefault);
  return `The server's file (${source}) says ${fileText}; ${settingLayerLabel(item.setBy)} uses ${activeText}. ${RESTART_NOTE}`;
}
