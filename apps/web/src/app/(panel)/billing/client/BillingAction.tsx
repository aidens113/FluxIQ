"use client";

import { Button, LinkButton } from "../../../../features/panel-kit";
import type { BillingAccount } from "./types";

/** The page's one main action: choose a plan when there is none, manage payment otherwise (nothing while a checkout is open). */
export function BillingAction(props: { account: BillingAccount | null; busy: boolean; onManagePayment(): void }) {
  const state = props.account?.state;
  if (state === undefined || state === "checkout-pending") return null;
  if (state === "none" || state === "ended") return <LinkButton href="/plans" variant="primary">Choose a plan</LinkButton>;
  return <Button variant="primary" busy={props.busy} onClick={props.onManagePayment}>Manage payment</Button>;
}
