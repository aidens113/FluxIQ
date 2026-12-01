// Barrel for the dispatcher: the port the supervisor's `project.dispatch`
// calls, the dispatcher that implements it, what it reaches outside itself,
// the parts a caller or test reads directly, and the call order assembly
// binds subflow inputs by.
// The brief's scope, which a rebuild of a submitted script maps as the dispatcher does (`../single-subflow/rebuild.ts`).
export * from "./host-lease.ts";
// The reset brief's completion schema, which the build's reset ports send as its request's (F3).
