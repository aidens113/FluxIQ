// The library is read to its last page; a cursor that does not move on is a failed read, not an endless one.

import assert from "node:assert/strict";
import { test } from "vitest";
import { fakeSubflowCards } from "../../../testing/library/index.ts";
import type { SubflowLibraryPort } from "../port.ts";
import { readLibrary } from "../read-library.ts";
import type { SubflowCard } from "../types.ts";

const NOW = new Date(2026, 10, 4, 12).getTime();

function pagedPort(total: number, stuck = false): SubflowLibraryPort {
  const [seed] = fakeSubflowCards(NOW);
  const cards: SubflowCard[] = Array.from({ length: total }, (_unused, index) => ({ ...seed!, partId: `part.${index}` }));
  return {
    list: async (query: { cursor?: string | null; limit?: number }) => {
      const start = stuck ? 0 : (query.cursor ? Number(query.cursor) : 0);
      const end = Math.min(total, start + (query.limit ?? 50));
      return { ok: true, value: { refused: false, parts: cards.slice(start, end), hasMore: stuck || end < total, nextCursor: stuck ? "same" : (end < total ? String(end) : null) } };
    }
  } as unknown as SubflowLibraryPort;
}

test("t1131 finding 16: reads every subflow of a library past the pages the old read stopped at", async () => {
  const answer = await readLibrary(pagedPort(1_230), "project-1", () => true);
  assert.ok(answer && "cards" in answer);
  assert.equal(answer.cards.length, 1_230);
});

test("t1131 finding 16: a cursor that does not move on ends the read with a plain problem", async () => {
  const answer = await readLibrary(pagedPort(400, true), "project-1", () => true);
  assert.ok(answer && "problem" in answer);
});
