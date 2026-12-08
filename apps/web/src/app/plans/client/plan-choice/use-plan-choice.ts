"use client";

import { useCallback, useEffect, useState } from "react";
import { readBillingStatus } from "../read-billing-status";
import type { BillingStatusAnswer } from "../types";
import { safeReturnTo } from "./return-to";
import { startCheckoutRequest } from "./start-checkout-request";

/** What `usePlanChoice` gives a page: the plans and billing, and the way to choose one. */
export type PlanChoice = {
  /** Null while billing is being read. */
  status: BillingStatusAnswer | null;
  /** True when a person with a billing account has no plan yet, so the page should offer the choice. */
  needsPlan: boolean;
  /** The plan whose checkout is opening, or null. */
  busyPlanId: string | null;
  /** The sentence why the last choice failed, or null. */
  failure: string | null;
  /** Starts Checkout of the plan and sends the person there; they come back to `returnTo`. */
  choose(planId: string): Promise<void>;
};

/**
 * The logic of choosing a plan inside another page (the cloud run page): reads
 * the plans and billing, and on a choice starts Checkout and hands the browser
 * to it. Checkout success and cancel return to `returnTo`, a same-origin path.
 * The visual component is `PlanChoice`, built on the panel page kit.
 */
export function usePlanChoice({ returnTo }: { returnTo: string }): PlanChoice {
  const [status, setStatus] = useState<BillingStatusAnswer | null>(null);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const place = safeReturnTo(returnTo);

  useEffect(() => {
    let live = true;
    void readBillingStatus().then((answer) => { if (live) setStatus(answer); });
    return () => { live = false; };
  }, []);

  const choose = useCallback(async (planId: string) => {
    setBusyPlanId(planId);
    setFailure(null);
    const answer = await startCheckoutRequest(planId, place);
    if (answer.ok) {
      window.location.assign(answer.url);
      return;
    }
    setBusyPlanId(null);
    setFailure(answer.error);
  }, [place]);

  const account = status !== null && status.ok ? status.account : null;
  return { status, needsPlan: account !== null && (account.state === "none" || account.state === "ended"), busyPlanId, failure, choose };
}
