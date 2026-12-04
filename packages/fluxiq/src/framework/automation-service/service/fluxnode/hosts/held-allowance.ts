/**
 * How long a host that others wait for keeps its place for a run a person holds, before it takes the place back and the
 * run parks (t1131 H-3; `../../../run-control/held-allowance.ts`): as long as an idle workspace stays open by default.
 * A host may set its own. It ends no run: a parked run is resumed by its person, and goes on from what it kept.
 */
export const FLUXNODE_HELD_RUN_ALLOWANCE_MS = 15 * 60 * 1000;
