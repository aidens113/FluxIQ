import { notFound } from "next/navigation";
import { createDefaultConnectionsInspectorService } from "fluxiq/connections/inspector";
import { ItemDetailView } from "../../../../features/connections-inspector";

export const dynamic = "force-dynamic";

type ConnectionItemPageProps = {
  readonly params: Promise<{
    readonly itemId: string;
  }>;
};

/** Dedicated Fact, Concept, Lexicon, Rule, or Chunk detail page with metrics, connections, and proof occurrences. */
export default async function ConnectionItemRoute({ params }: ConnectionItemPageProps) {
  const { itemId } = await params;
  let decodedId: string;
  try {
    decodedId = decodeURIComponent(itemId);
  } catch {
    notFound();
  }

  const service = createDefaultConnectionsInspectorService();
  const response = service.getItemDetail(decodedId);
  if (response === undefined) {
    notFound();
  }

  return <ItemDetailView response={response} />;
}
