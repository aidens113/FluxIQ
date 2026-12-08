// Barrel for the person-needed handler chain (I4): the parking-port decorator, which needs it
// offers and how, the one answer a handler may give, and the record of each settled need. The
// steps the decorator takes (`entries.ts`, `race.ts`, `relay.ts`, `solve.ts`, `turn.ts`)
// are its own and not re-exported.
export * from "./handler-answer.ts";
export * from "./need/index.ts";
export * from "./port.ts";
export type * from "./types.ts";
