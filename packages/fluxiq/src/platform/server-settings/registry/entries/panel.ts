import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { panelAccentSchema, panelLogoSchema, serverEnumSchema, serverStringSchema } from "../schemas/index.ts";
import { PANEL_PRESET_IDS } from "./panel-preset-ids.ts";

/**
 * Panel-only: Core's default, the settings file and the panel's workspace set them. A client, a FluxNode or a run
 * never does, since they change what the panel shows, not how a run behaves. Kind `access` is how the registry says so
 * (`SETTINGS_ACCESS_LAYERS`), and it puts them under the administrator's own permission.
 */
const PANEL = { kind: "access", layers: ["default", "server", "workspace"], merge: "replace", carrier: "none" } as const;

/** What a deployment's panel shows (`panel.preset`) and how it is branded (`panel.brand.*`). */
export const PANEL_SETTINGS_REGISTRY: readonly SettingDefinition<unknown>[] = Object.freeze([
  {
    ...PANEL,
    key: "panel.preset",
    schema: serverEnumSchema(PANEL_PRESET_IDS),
    default: "full",
    description: "Which screens and Settings tools the panel shows: full, data-collection or task-automation. It hides only; what a person may do is still decided by their access."
  },
  {
    ...PANEL,
    key: "panel.brand.name",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "the registered product's name, else FluxIQ.",
    description: "The product name the panel shows."
  },
  {
    ...PANEL,
    key: "panel.brand.logo",
    schema: panelLogoSchema(),
    default: undefined,
    derivedDefault: "the registered product's logo, else FluxIQ's mark.",
    description: "The logo the panel shows: an https address, or a path on the panel's own origin."
  },
  {
    ...PANEL,
    key: "panel.brand.accent",
    schema: panelAccentSchema(),
    default: undefined,
    derivedDefault: "the registered product's accent, else FluxIQ's blue.",
    description: "The accent colour of buttons and links, as a six-digit hex colour that reads clearly on the panel's white surfaces."
  }
]);
