import type { EnvironmentView } from "../view.ts";
import { withoutEnvironmentSecretValues } from "./value-without-secrets.ts";

/**
 * A view as it may leave a client or be kept by Core: every attribute a node
 * marks secret is dropped, value and all, at any depth. The names stay in
 * `secret`, which says only that something was withheld. The view given is
 * never changed; one with nothing to drop comes back as itself.
 */
export function environmentViewWithoutSecrets(view: EnvironmentView): EnvironmentView {
  return withoutEnvironmentSecretValues(view);
}
