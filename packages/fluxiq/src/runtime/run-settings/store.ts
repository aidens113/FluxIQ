// The one store of run settings frames, and of the process's server layer, however many copies of
// Core a process loads (the t738 pattern, `../run-overrides/store.ts`): the web panel bundles Core
// while the domain imports Core's `dist`, so a module-local store would be two. The first
// registered symbol holds only the AsyncLocalStorage instance, never a frame: each frame lives in
// its own run's async context, so concurrent runs never see each other's settings. The second holds
// the server layer's box. Internal to this directory.

import { AsyncLocalStorage } from "node:async_hooks";
import type { ResolvedSettings, SettingsSourceValues } from "@fluxiq/contracts/settings";

const FRAME = Symbol.for("fluxiq.automation-studio.run-settings");
const SERVER = Symbol.for("fluxiq.automation-studio.run-settings.server");

type Frames = AsyncLocalStorage<Readonly<ResolvedSettings>>;
type ServerBox = { layer: SettingsSourceValues };

const holder = globalThis as typeof globalThis & { [FRAME]?: Frames; [SERVER]?: ServerBox };

export const automationStudioRunSettingsStore: Frames = holder[FRAME] ??= new AsyncLocalStorage<Readonly<ResolvedSettings>>();

export const automationStudioServerSettingsBox: ServerBox = holder[SERVER] ??= { layer: {} };
