import { createDefaultConnectionsInspectorService, openConnectionsModelDbSource } from "fluxiq/connections/inspector";
import { ConnectionsInspectorWorkspace } from "../../../features/connections-inspector";

export const dynamic = "force-dynamic";

/** Landmark nodes the viewer starts from when the full model database is mounted. */
const LANDMARK_MAX_NODES = 320;

type ConnectionsPageProps = {
  readonly searchParams?: Promise<{
    readonly tab?: string;
    readonly proof?: string;
  }>;
};

/**
 * Interactive Symbolic Model Debug Viewer. With a built model database
 * (`.fluxiq/models/global-model.sqlite`) it starts from a landmark slice and streams
 * neighborhoods on demand; without one it shows the bundled in-memory model whole.
 */
export default async function ConnectionsRoute({ searchParams }: ConnectionsPageProps) {
  const resolvedParams = searchParams !== undefined ? await searchParams : undefined;
  const service = createDefaultConnectionsInspectorService();
  const proofTrees = service.listProofTrees();
  const verification = service.getVerificationSummary();
  const modelDb = await openConnectionsModelDbSource();
  const initialSnapshot = modelDb !== undefined ? await modelDb.getLandmarks(LANDMARK_MAX_NODES) : service.getGraphSnapshot();
  const stats = modelDb !== undefined ? await modelDb.getStats() : undefined;
  const initialTab = resolvedParams?.tab === "proofs" ? "proofs" : "graph";
  const initialProofId =
    typeof resolvedParams?.proof === "string" && resolvedParams.proof.length > 0 ? resolvedParams.proof : undefined;

  return (
    <ConnectionsInspectorWorkspace
      initialSnapshot={initialSnapshot}
      proofTrees={proofTrees}
      verification={verification}
      initialTab={initialTab}
      {...(stats !== undefined
        ? { streaming: { totalFacts: stats.totalFacts, totalLexicon: stats.totalLexicon, totalRules: stats.totalRules } }
        : {})}
      {...(initialProofId !== undefined ? { initialProofId } : {})}
    />
  );
}
