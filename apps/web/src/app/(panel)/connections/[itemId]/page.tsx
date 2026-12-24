import { notFound } from "next/navigation";
import { createDefaultConnectionsInspectorService, openConnectionsModelDbSource } from "fluxiq/connections/inspector";
import { ItemDetailView } from "../../../../features/connections-inspector";

export const dynamic = "force-dynamic";

/** Neighbors an item page shows when read from the model database. */
const ITEM_NEIGHBOR_MAX_NODES = 120;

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

  // The bundled model carries the sample proof trees; the database carries everything else.
  const fromMemory = createDefaultConnectionsInspectorService().getItemDetail(decodedId);
  if (fromMemory !== undefined) return <ItemDetailView response={fromMemory} />;
  const modelDb = await openConnectionsModelDbSource();
  const fromDb = modelDb !== undefined ? await modelDb.getItemDetail(decodedId, ITEM_NEIGHBOR_MAX_NODES) : undefined;
  if (fromDb === undefined) notFound();
  return <ItemDetailView response={fromDb} />;
}
