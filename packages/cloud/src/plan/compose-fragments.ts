import type { ComposeFragment } from "./types.ts";

/**
 * The optional Compose fragments of deploy/compose/ a deployment adds after
 * the override, each chosen by the config: the plan copies a chosen file into
 * the bundle unchanged and passes it to Compose, on every driver and in both
 * modes. A fragment labels what it creates with `${FLUXIQ_CLOUD_PROJECT}`, so
 * `down` removes it. Adding one is one line here, e.g.
 * `{ file: "data-mirror.compose.yml", when: (config) => <the config asks for it> }`.
 */
export const COMPOSE_FRAGMENTS: readonly ComposeFragment[] = [];
