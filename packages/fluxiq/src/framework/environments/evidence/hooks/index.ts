// What Core asks an environment's evidence runtime beside running its calls:
// Core's own look (`look/`), the words a call names (`call-words/`), what a judge
// is shown of an answer (`judge/`), and whether the next call of an ordered batch
// still stands on the view it was written on (`continuation/`). Each is built
// from the views the client sent and the environment's own attributes table, so
// no definition declares any of it.
export * from "./call-words/index.ts";
export * from "./continuation/index.ts";
export * from "./judge/index.ts";
export * from "./look/index.ts";
