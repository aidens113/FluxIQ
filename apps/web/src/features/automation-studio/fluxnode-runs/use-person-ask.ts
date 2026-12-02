"use client";

// A run's moment that needs the person, held until they answer it. `ask` is what a run's `askPerson` is; the
// panel shows `pending` and calls `answer` with what they chose. Leaving the view without answering is "declined".

import { useCallback, useEffect, useRef, useState } from "react";
import type { PanelPersonAnswer, PanelPersonNeeded } from "./run-types";

export type PersonAsk = {
  pending: PanelPersonNeeded | null;
  ask(event: PanelPersonNeeded): Promise<PanelPersonAnswer>;
  answer(outcome: PanelPersonAnswer): void;
};

export function usePersonAsk(): PersonAsk {
  const [pending, setPending] = useState<PanelPersonNeeded | null>(null);
  const resolver = useRef<((outcome: PanelPersonAnswer) => void) | null>(null);
  const ask = useCallback((event: PanelPersonNeeded) => new Promise<PanelPersonAnswer>((resolve) => {
    resolver.current = resolve;
    setPending(event);
  }), []);
  const answer = useCallback((outcome: PanelPersonAnswer) => {
    resolver.current?.(outcome);
    resolver.current = null;
    setPending(null);
  }, []);
  useEffect(() => () => {
    resolver.current?.("declined");
    resolver.current = null;
  }, []);
  return { pending, ask, answer };
}
