// The contracts half of the settings registry: behaviour, then access.

import type { SettingsRegistry } from "../definition.ts";
import { SETTINGS_ACCESS_REGISTRY } from "./access-registry.ts";
import { SETTINGS_BEHAVIOUR_REGISTRY } from "./behaviour-registry.ts";

/** Every setting the contracts declare. The server adds its own half (`server.*` read at start) when it resolves. */
export const SETTINGS_REGISTRY: SettingsRegistry = Object.freeze([...SETTINGS_BEHAVIOUR_REGISTRY, ...SETTINGS_ACCESS_REGISTRY]);
