// One declaration per FluxIQ setting (settings plan, "The registry"): its key, its one
// validation, its default, which layers may set it, and how the layers combine. Browser-safe,
// so the SDK, the panel and the server check values against the same declarations.

import type { z } from "zod";
import type { SETTING_LAYERS } from "./layers.ts";

/**
 * - `behaviour`: how Core does the work; settable at every layer it lists;
 * - `access`: who may do what (sign-in, permissions, keys); only the layers in
 *   `SETTINGS_ACCESS_LAYERS` may set it;
 * - `server`: read once when the server starts; Core's default and the server's file only.
 */
export type SettingKind = "behaviour" | "access" | "server";

/** A layer a value can come from: one of `SETTING_LAYERS`. */
export type SettingLayer = (typeof SETTING_LAYERS)[number];

/**
 * - `replace`: the highest layer that sets the key wins;
 * - `lowest`: the smallest value any layer sets wins (a ceiling);
 * - `entries`: a map merged by id, a higher layer's entry replacing a lower one whole, and
 *   `{ mode: "default" }` dropping it.
 */
export type SettingMerge = "replace" | "lowest" | "entries";

/**
 * Which existing request field carries the key from a client, FluxNode or run: a FluxNode's
 * `options`, its `overrides`, the run's `context`, or none (the key is not sent per run).
 */
export type SettingCarrier = "options" | "overrides" | "context" | "none";

/** A finer panel scope a key reads inside its layer: a person (workspace layer), a Flow or a task (project layer). */
export type SettingScope = "flow" | "task" | "person";

/**
 * - `key`: a dotted path, the same at every layer: `budgetUsd`, `deadlines.llmCallMs`;
 * - `schema`: the one validation, used by the FluxNode `options` and `overrides` schemas too;
 * - `default`: Core's default; `undefined` when Core derives it, and `derivedDefault` says how;
 * - `description`: plain words for the panel and the docs;
 * - `layers`: the layers that may set it, always including `default`;
 * - `fallback`: another key whose value stands when no layer set this one;
 * - `scopes`: the finer panel scopes this key reads;
 * - `record`: set only on a pointer entry, whose value is a record kept by the program this
 *   names, never a value any layer sets; listed so "who may set this" is answered in one place.
 */
export type SettingDefinition<T = unknown> = {
  readonly key: string;
  readonly schema: z.ZodType<T>;
  readonly default: T | undefined;
  readonly derivedDefault?: string;
  readonly description: string;
  readonly kind: SettingKind;
  readonly layers: readonly SettingLayer[];
  readonly merge: SettingMerge;
  readonly fallback?: string;
  readonly carrier: SettingCarrier;
  readonly scopes?: readonly SettingScope[];
  readonly record?: string;
};

/** A list of setting declarations: the contracts half (behaviour and access) or the server's own. */
export type SettingsRegistry = readonly SettingDefinition<unknown>[];
