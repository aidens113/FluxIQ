import type { SettingLayer } from "@fluxiq/contracts/settings";

/** One panel setting's effective value and where it came from: the layer, and the file's path when the file set it. */
export type PanelSetting<T> = {
  readonly value: T;
  readonly setBy: SettingLayer;
  readonly from?: string | undefined;
};

/** The panel's own settings, resolved: which preset it shows, and the branding set for it (a field is undefined when no layer set it). */
export type PanelSettings = {
  readonly preset: PanelSetting<string>;
  readonly brand: {
    readonly name: PanelSetting<string | undefined>;
    readonly logo: PanelSetting<string | undefined>;
    readonly accent: PanelSetting<string | undefined>;
  };
};
