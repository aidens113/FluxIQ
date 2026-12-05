import { isEnvironmentNodeReference, type Environment } from "@fluxiq/contracts/environment-nodes";

/** What the projection of a model's request knows of one environment (`environmentModelLens`). */
export type EnvironmentModelLens = {
  /**
   * The attributes whose values the model is shown, in the table's declared order. One that refers to another node is
   * not one of them: the model reads that node's id, and the value is a ref.
   */
  readonly shown: readonly string[];
};

/** The lens of one environment, made once when its evidence runtime is. */
export function environmentModelLens(environment: Environment): EnvironmentModelLens {
  return {
    shown: Object.entries(environment.attributes).filter(([, declaration]) => declaration.showToModel !== false && !isEnvironmentNodeReference(declaration)).map(([name]) => name)
  };
}
