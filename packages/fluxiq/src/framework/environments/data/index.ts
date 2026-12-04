// What an action that returns rows (`returns: "data"`) comes to: its rows read
// whole, streamed ones through the project's captures (`read-answer.ts`, over
// `read/`), what the model is shown of them (`model/`), more of them on request
// (`more/`), and what the result path takes from them (`result/`).
export * from "./answer.ts";
export type * from "./captures.ts";
export * from "./model/index.ts";
export * from "./more/index.ts";
export * from "./read-answer.ts";
export * from "./read/index.ts";
export * from "./result/index.ts";
