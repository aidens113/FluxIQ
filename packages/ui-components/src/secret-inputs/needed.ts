/** An input a run needs given again to be carried on (`FluxNodeRunResult.secretInputsNeeded`): its name, and whether it is written as text or as JSON. */
export type SecretInputNeeded = { name: string; takes: "text" | "json" };
