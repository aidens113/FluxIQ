import { createDefaultConnectionsInspectorService } from "fluxiq/connections/inspector";
import { ConnectionsInspectorWorkspace } from "../../../features/connections-inspector";

export const dynamic = "force-dynamic";

type ConnectionsPageProps = {
  readonly searchParams?: Promise<{
    readonly tab?: string;
    readonly proof?: string;
  }>;
};

/** Interactive Symbolic Model Debug Viewer: Web Graph, 2D multi-dimensional projection, and Contrastive Proof Trees. */
export default async function ConnectionsRoute({ searchParams }: ConnectionsPageProps) {
  const resolvedParams = searchParams !== undefined ? await searchParams : undefined;
  const service = createDefaultConnectionsInspectorService();
  const initialSnapshot = service.getGraphSnapshot();
  const proofTrees = service.listProofTrees();
  const verification = service.getVerificationSummary();
  const initialTab = resolvedParams?.tab === "proofs" ? "proofs" : "graph";
  const initialProofId =
    typeof resolvedParams?.proof === "string" && resolvedParams.proof.length > 0
      ? resolvedParams.proof
      : undefined;

  return (
    <ConnectionsInspectorWorkspace
      initialSnapshot={initialSnapshot}
      proofTrees={proofTrees}
      verification={verification}
      initialTab={initialTab}
      {...(initialProofId !== undefined ? { initialProofId } : {})}
    />
  );
}
