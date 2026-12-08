"use client";

import { Button, ErrorState, InlineNotice, LinkButton, SkeletonRows } from "../../../../features/panel-kit";
import { describePlan } from "../describe-plan";
import { planStateSentence } from "./plan-state-sentence";
import type { PlanChoice } from "./use-plan-choice";

/** The plan choice as the panel page kit draws it, over what `usePlanChoice` read. */
export function PlanChoiceView(props: { choice: PlanChoice; returned: "success" | "cancel" | null }) {
  const { choice, returned } = props;
  const status = choice.status;
  if (status === null) return <SkeletonRows label="Reading your plans" />;
  if (!status.ok) {
    if (status.status === 401) return <InlineNotice tone="error" message="Sign in to choose a plan." action={<LinkButton href="/" variant="primary">Sign in</LinkButton>} />;
    return <ErrorState title="Could not read your plans" message={status.error} />;
  }
  const account = status.account;
  return (
    <div className="plan-choice">
      {returned === "success" ? <InlineNotice tone="success" message="Thank you. Your payment is being confirmed, and your plan shows as active once it is." /> : null}
      {returned === "cancel" ? <InlineNotice tone="info" message="Checkout was cancelled. Nothing was charged." /> : null}
      {account === null
        ? <InlineNotice tone="warning" message="This workspace has no billing account of its own, so it cannot choose a plan here." />
        : <p>{planStateSentence(account.state)}</p>}
      <ul className="plan-choice-list">
        {status.plans.map((plan) => (
          <li className="plan-choice-option" key={plan.id}>
            <div>
              <strong>{plan.name}</strong>
              <p>{describePlan(plan)}</p>
            </div>
            <Button variant={choice.needsPlan ? "primary" : "secondary"} busy={choice.busyPlanId === plan.id} disabled={account === null || choice.busyPlanId !== null} onClick={() => void choice.choose(plan.id)}>
              {choice.busyPlanId === plan.id ? "Opening checkout" : "Choose"}
            </Button>
          </li>
        ))}
      </ul>
      {choice.failure ? <InlineNotice tone="error" message={choice.failure} /> : null}
    </div>
  );
}
