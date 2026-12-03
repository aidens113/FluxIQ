// What an action that returns rows (`returns: "data"`) comes to: its rows read
// whole (`read/`), what the model is shown of them (`model/`), more of them on
// request (`more/`), and what the result path takes from them (`result/`).
export * from "./answer.ts";
export * from "./model/index.ts";
export * from "./more/index.ts";
export * from "./read/index.ts";
export * from "./result/index.ts";
