"use client";

import { useState, type FormEvent } from "react";
import { buildItemHref, formatLayerLabel, formatNodeKindLabel } from "../model";
import type { ModelSearchHit, ModelSearchResponse, ModelStreamTotals } from "./useModelStream";

export type ModelSearchBoxProps = {
  readonly totals: ModelStreamTotals;
  readonly loadingId: string | null;
  readonly error: string | null;
  readonly onSearch: (text: string) => Promise<ModelSearchResponse>;
  readonly onOpen: (hit: ModelSearchHit) => void;
};

/** Searches the whole model database, not just the visible slice, and opens a hit in the graph or detail view. */
export function ModelSearchBox({ totals, loadingId, error, onSearch, onOpen }: ModelSearchBoxProps) {
  const [text, setText] = useState("");
  const [result, setResult] = useState<ModelSearchResponse | null>(null);
  const [lastQuery, setLastQuery] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = text.trim();
    setSearching(true);
    setSearchError(null);
    try {
      const response = await onSearch(trimmed);
      setResult(response);
      setLastQuery(trimmed);
    } catch (caught) {
      setSearchError(caught instanceof Error ? caught.message : "Search failed.");
    } finally {
      setSearching(false);
    }
  }

  const hits = result?.items ?? [];
  const totalEstimate = result?.totalCountEstimate ?? result?.totalCount ?? hits.length;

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
          placeholder="Find any word or concept, e.g. checkout, currency, oxygen, semver"
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="ci-chip" disabled={searching || text.trim().length === 0}>
          {searching ? "Searching" : "Search"}
        </button>
      </form>
      {searchError !== null || error !== null ? <p className="ci-model-search-error">{searchError ?? error}</p> : null}
      {loadingId !== null ? <p className="ci-model-search-loading">Loading the neighborhood of {loadingId}</p> : null}
      {result !== null && lastQuery !== null ? (
        <p className="ci-subtitle ci-mono" data-testid="ci-model-search-meta">
          {hits.length === 0
            ? `No matches found for "${lastQuery}".`
            : `Showing ${hits.length} of ${result.isTruncated === true ? `~${totalEstimate.toLocaleString()}` : totalEstimate.toLocaleString()} hit(s)${result.isTruncated === true ? " (top-ranked truncated slice)" : ""}${result.mode !== undefined ? ` · ${result.mode}` : ""}${result.elapsedUs !== undefined ? ` · ${(result.elapsedUs / 1000).toFixed(2)} ms` : ""}`}
        </p>
      ) : null}
      {hits.length > 0 ? (
        <ul className="ci-model-search-hits">
          {hits.map((hit) => (
            <li key={hit.id} className="ci-edge-row">
              <button type="button" className="ci-model-search-hit" onClick={() => onOpen(hit)}>
                <span className="ci-model-search-hit-label">{hit.label}</span>
                <span className="ci-pill">{formatNodeKindLabel(hit.kind as Parameters<typeof formatNodeKindLabel>[0])}</span>
                <span className="ci-pill">{formatLayerLabel(hit.layer as Parameters<typeof formatLayerLabel>[0])}</span>
              </button>
              <a className="ci-inline-link ci-mono" href={buildItemHref(hit.id)}>
                Detail →
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
