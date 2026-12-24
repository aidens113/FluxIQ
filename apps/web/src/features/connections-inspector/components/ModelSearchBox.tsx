"use client";

import { useState, type FormEvent } from "react";
import { formatLayerLabel, formatNodeKindLabel } from "../model";
import type { ModelSearchHit, ModelStreamTotals } from "./useModelStream";

export type ModelSearchBoxProps = {
  readonly totals: ModelStreamTotals;
  readonly loadingId: string | null;
  readonly error: string | null;
  readonly onSearch: (text: string) => Promise<readonly ModelSearchHit[]>;
  readonly onOpen: (hit: ModelSearchHit) => void;
};

/** Searches the whole model database, not just the visible slice, and opens a hit in the graph. */
export function ModelSearchBox({ totals, loadingId, error, onSearch, onOpen }: ModelSearchBoxProps) {
  const [text, setText] = useState("");
  const [hits, setHits] = useState<readonly ModelSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSearching(true);
    setSearchError(null);
    try {
      setHits(await onSearch(text));
    } catch (caught) {
      setSearchError(caught instanceof Error ? caught.message : "Search failed.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <section className="ci-model-search" aria-label="Search the full model">
      <p className="ci-model-search-totals">
        Full model: {totals.totalFacts.toLocaleString()} facts, {totals.totalLexicon.toLocaleString()} lexicon entries,{" "}
        {totals.totalRules.toLocaleString()} rules. The graph shows a slice; click any node to load its neighborhood.
      </p>
      <form className="ci-model-search-form" onSubmit={(event) => void submit(event)}>
        <input
          className="ci-search-input"
          type="search"
          value={text}
          placeholder="Find any word or concept, e.g. flask, procure, invoice"
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="ci-chip" disabled={searching || text.trim().length === 0}>
          {searching ? "Searching" : "Search"}
        </button>
      </form>
      {searchError !== null || error !== null ? <p className="ci-model-search-error">{searchError ?? error}</p> : null}
      {loadingId !== null ? <p className="ci-model-search-loading">Loading the neighborhood of {loadingId}</p> : null}
      {hits.length > 0 ? (
        <ul className="ci-model-search-hits">
          {hits.map((hit) => (
            <li key={hit.id}>
              <button type="button" className="ci-model-search-hit" onClick={() => onOpen(hit)}>
                <span className="ci-model-search-hit-label">{hit.label}</span>
                <span className="ci-pill">{formatNodeKindLabel(hit.kind as Parameters<typeof formatNodeKindLabel>[0])}</span>
                <span className="ci-pill">{formatLayerLabel(hit.layer as Parameters<typeof formatLayerLabel>[0])}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
