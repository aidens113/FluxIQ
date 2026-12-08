"use client";

import "./plan-choice.css";
import { PlanChoiceView } from "./PlanChoiceView";
import { useCheckoutReturn } from "./use-checkout-return";
import { usePlanChoice } from "./use-plan-choice";

/**
 * Choosing a plan inside any page: the plans, Checkout, and the way back to
 * `returnTo` (a same-origin path, such as the cloud run page). Plain words:
 * a plan buys cloud browsers and seats.
 */
export function PlanChoice(props: { returnTo: string }) {
  const returned = useCheckoutReturn();
  const choice = usePlanChoice({ returnTo: props.returnTo });
  return <PlanChoiceView choice={choice} returned={returned} />;
}
