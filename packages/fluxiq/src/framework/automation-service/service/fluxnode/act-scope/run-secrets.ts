import type { JsonObject } from "../../../../../core/index.ts";
import type { FluxNodeOwnerFlows } from "../owner-flows.ts";
import { isRegisteredPipeline } from "../pipeline/is-registered-pipeline.ts";
import type { FluxNodeRegistered } from "../pipeline/index.ts";
import { fluxNodePipelineSourceSecrets } from "./pipeline-source-secrets.ts";
import { fluxNodeSecretBindings } from "./secret-bindings.ts";

/**
 * What a run withholds from everything it tells and from its record, from the first one written (`../fluxnode-run.ts`):
 * the `texts` its secret bindings hold in its inputs (a FluxNode's secret inputs, and what a pipeline's inputs give a
 * mapped call's), and the `inputNames` its record keeps as they are, since its registration declares them or reads a
 * secret from them.
 */
export async function fluxNodeRunSecrets(registered: FluxNodeRegistered, inputs: JsonObject, flows: Pick<FluxNodeOwnerFlows, "find">): Promise<{ texts: string[]; inputNames: string[] }> {
  const { pointers } = await fluxNodeSecretBindings(registered, inputs, flows);
  const declared = isRegisteredPipeline(registered) ? registered.pipeline.inputs : registered.spec.inputs;
  const read = pointers.map((pointer) => pointer.split("/")[2]).filter((step): step is string => step !== undefined).map((step) => step.replaceAll("~1", "/").replaceAll("~0", "~"));
  return { texts: fluxNodePipelineSourceSecrets(inputs, pointers), inputNames: [...new Set([...Object.keys(declared?.properties ?? {}), ...read])] };
}
