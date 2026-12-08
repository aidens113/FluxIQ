// Barrel for person-needed handlers (I4): who else is offered a moment that needs a person while
// the person is asked, as a decorator on the parking port. The person is always last, and a
// permission question is only ever relayed.
//
// - `types.ts`: a handler as the runtime holds it, and the factory that builds one;
// - `chain/`: the decorator and the chain it runs;
// - `registry/`: in-process handlers, the self-hosted plugin form;
// - `default-factories.ts`: the factories the engine binds at start;
// - `http/`: the first-party HTTP hand-off handler and its callback. Node-only (sockets, DNS,
//   crypto), so it has its own barrel, imported by the engine that binds it, and is not re-exported
//   here: this barrel stays safe for the conversation port's every host.
export * from "./chain/index.ts";
export * from "./default-factories.ts";
export * from "./registry/index.ts";
export type * from "./types.ts";
