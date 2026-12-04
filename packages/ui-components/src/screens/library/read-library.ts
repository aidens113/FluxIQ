import type { SubflowLibraryPort } from "./port.ts";
import type { SubflowCard } from "./types.ts";

const PAGE = 50;

/** Every subflow of the project, or why they could not be read, in words. Never throws. */
export async function readLibrary(port: SubflowLibraryPort, projectId: string, stillWanted: () => boolean): Promise<{ cards: SubflowCard[] } | { problem: string } | undefined> {
  const cards: SubflowCard[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  // Every page, to the last (t1131 finding 16): a library is not cut at some number of subflows.
  for (;;) {
    const answer = await port.list({ projectId, limit: PAGE, ...(cursor === null ? {} : { cursor }) });
    if (!stillWanted()) return undefined;
    if (!answer.ok) return { problem: `Could not read your subflows. ${answer.sentence}` };
    if (answer.value.refused) return { problem: "Your subflows cannot be read right now." };
    cards.push(...answer.value.parts);
    if (!answer.value.hasMore || answer.value.nextCursor === null) break;
    if (seen.has(answer.value.nextCursor)) return { problem: "Your subflows could not be read to the end." };
    seen.add(answer.value.nextCursor);
    cursor = answer.value.nextCursor;
  }
  return { cards };
}
