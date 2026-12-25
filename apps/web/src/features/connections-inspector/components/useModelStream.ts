"use client";

import { useCallback, useRef, useState } from "react";
import type { InspectorGraphSnapshot } from "fluxiq/connections/inspector";
import { mergeGraphSnapshots } from "../model";

/** Totals of the mounted model database, shown so the visible slice is never mistaken for the whole. */
export type ModelStreamTotals = {
  readonly totalFacts: number;
  readonly totalLexicon: number;
  readonly totalRules: number;
};

export type ModelSearchHit = {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly layer: string;
};

export type ModelSearchResponse = {
  readonly items: readonly ModelSearchHit[];
  readonly totalCount: number;
  readonly totalCountEstimate?: number;
  readonly isTruncated?: boolean;
  readonly mode?: string;
  readonly elapsedUs?: number;
};

export type ModelStream = {
  readonly graph: InspectorGraphSnapshot;
  readonly loadingId: string | null;
  readonly error: string | null;
  readonly expand: (focusId: string, depth: 1 | 2) => Promise<void>;
  readonly search: (text: string) => Promise<ModelSearchResponse>;
};

/**
 * Holds the graph the viewer draws and, when a model database is mounted, grows it with the
 * neighborhood of whatever the person opens. Each focus and depth is fetched once.
 */
export function useModelStream(initial: InspectorGraphSnapshot, enabled: boolean): ModelStream {
  const [graph, setGraph] = useState(initial);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fetched = useRef(new Set<string>());

  const expand = useCallback(
    async (focusId: string, depth: 1 | 2) => {
      if (!enabled) return;
      const key = `${focusId}|${String(depth)}`;
      if (fetched.current.has(key)) return;
      fetched.current.add(key);
      setLoadingId(focusId);
      setError(null);
      try {
        const response = await fetch(`/api/connections/neighborhood?focusId=${encodeURIComponent(focusId)}&depth=${String(depth)}`);
        if (!response.ok) throw new Error(`The model database answered ${String(response.status)}.`);
        const incoming = (await response.json()) as InspectorGraphSnapshot;
        setGraph((current) => mergeGraphSnapshots(current, incoming));
      } catch (caught) {
        fetched.current.delete(key);
        setError(caught instanceof Error ? caught.message : "The neighborhood could not be loaded.");
      } finally {
        setLoadingId((current) => (current === focusId ? null : current));
      }
    },
    [enabled]
  );

  const search = useCallback(
    async (text: string): Promise<ModelSearchResponse> => {
      if (!enabled || text.trim().length === 0) {
        return { items: [], totalCount: 0, totalCountEstimate: 0, isTruncated: false };
      }
      const response = await fetch(`/api/connections/search?q=${encodeURIComponent(text.trim())}`);
      if (!response.ok) throw new Error(`The model database answered ${String(response.status)}.`);
      const body = (await response.json()) as ModelSearchResponse;
      return body;
    },
    [enabled]
  );

  return { graph, loadingId, error, expand, search };
}
