import { buildCatalogArchetype } from "./catalog-archetype.ts";
import { buildCodingArchetype } from "./coding-archetype.ts";
import { buildDetourArchetype } from "./detour-archetype.ts";
import { createSeededRandom } from "./prng.ts";
import { buildScienceArchetype } from "./science-archetype.ts";
import { buildSpatialArchetype } from "./spatial-archetype.ts";
import type { GeneratedRandomizedEnvironment, RandomizedArchetype } from "./types.ts";

/** Deterministically generates one unseen procedural environment for `(seed, archetype)`. */
export function generateRandomizedEnvironment(
  seed: number,
  archetype: RandomizedArchetype
): GeneratedRandomizedEnvironment {
  const archetypeSalt =
    archetype === "catalog_selection"
      ? 101
      : archetype === "detour_recovery"
        ? 211
        : archetype === "spatial_occlusion"
          ? 307
          : archetype === "coding_diagnostics"
            ? 401
            : 503;
  const rng = createSeededRandom((seed * 7919) ^ archetypeSalt);

  switch (archetype) {
    case "catalog_selection":
      return buildCatalogArchetype(seed, rng);
    case "detour_recovery":
      return buildDetourArchetype(seed, rng);
    case "spatial_occlusion":
      return buildSpatialArchetype(seed, rng);
    case "coding_diagnostics":
      return buildCodingArchetype(seed, rng);
    case "science_hazard":
      return buildScienceArchetype(seed, rng);
  }
}
