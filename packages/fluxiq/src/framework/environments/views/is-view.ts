import { environmentViewSchema, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/** Whether a value a client sent has a view's shape. Whether it fits the definition is `checkEnvironmentView`'s question. */
export function isEnvironmentView(value: unknown): value is EnvironmentView {
  return environmentViewSchema.safeParse(value).success;
}
