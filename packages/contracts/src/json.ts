// Public subpath `@fluxiq/contracts/json`: reading and writing JSON however deep it nests.
// Kept apart from `@fluxiq/contracts/core`, which stays the three JSON types alone, so a
// consumer can read those types without any of this runtime code.
export * from "./json/index.ts";
