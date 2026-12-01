import type { FluxNodeScope } from "../../fluxnode/spec/index.ts";
import type { EnvironmentView } from "../view.ts";

/** Where a FluxNode may run in this environment. A FluxNode whose scope restricts where it runs only runs where `allows` is declared. */
export type EnvironmentScope = {
  /** Validates a FluxNode's start: true, or why not. */
  start?: (start: string) => true | string;
  /** Is this view inside the FluxNode's scope. */
  allows?: (view: EnvironmentView, scope: FluxNodeScope) => boolean;
};
