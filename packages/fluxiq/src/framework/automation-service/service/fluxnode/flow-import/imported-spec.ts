// The FluxNode an exported Flow served (t1114 B13): its spec, which the export carries in the exported Flow's own
// metadata (`fluxNode.spec`, `../owner-flows.ts`), checked as the contract checks a spec and held to the export's
// spec hash, so what is registered is exactly what the export says it served. A pipeline's Flow is not one.

import { fluxNodeSpecHash, parseFluxNodeSpec, type FluxNodeFlowExport, type FluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import type { FluxNodeServiceRefusal } from "../fluxnode-service.ts";

const AT = "/flow/flow/artifact/metadata/fluxNode";

export async function fluxNodeImportedSpec(exported: FluxNodeFlowExport): Promise<{ spec: FluxNodeSpec } | { refusal: FluxNodeServiceRefusal }> {
  const artifact = exported.flow.artifact;
  const metadata = isRecord(artifact) ? artifact.metadata : undefined;
  const said = isRecord(metadata) ? metadata.fluxNode : undefined;
  if (isRecord(said) && said.pipeline !== undefined) return refused("A pipeline's Flow is made from the pipeline: register the pipeline itself instead of importing its Flow.", "import_flow.pipeline", AT);
  const parsed = parseFluxNodeSpec(isRecord(said) ? said.spec : undefined);
  if (!parsed.ok) return refused("This export does not carry the spec of the FluxNode it served, so there is nothing to file it under.", "import_flow.no_spec", `${AT}/spec`);
  if ((await fluxNodeSpecHash(parsed.value)) !== exported.specHash) return refused("The spec this export carries does not have the spec hash the export names, so it is not the FluxNode the export served.", "import_flow.spec_hash_mismatch", "/flow/specHash");
  return { spec: parsed.value };
}

function refused(message: string, code: string, path: string): { refusal: FluxNodeServiceRefusal } {
  return { refusal: { code: "invalid_request", message, issues: [{ path, code, message }] } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
