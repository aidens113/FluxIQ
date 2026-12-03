// The one switch for who may set an access setting (settings plan, "Access settings").

import type { SettingLayer } from "./definition.ts";

/**
 * The layers an access setting may be set at: Core's default, the server's settings file,
 * and the panel (workspace and project). Clients, FluxNodes and runs may not.
 *
 * This is the lead's reading ("overrides change behaviour, never permissions"), awaiting the
 * user's answer (settings plan, Open Questions 1). It is not the user's rule. Widening or
 * narrowing access is this one edit; a registry test refuses any access entry outside it.
 */
export const SETTINGS_ACCESS_LAYERS: readonly SettingLayer[] = Object.freeze(["default", "server", "workspace", "project"] as const);
