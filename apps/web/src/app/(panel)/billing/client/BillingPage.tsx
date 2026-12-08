"use client";

import { useState } from "react";
import { PageLayout, ResourceView, useResource } from "../../../../features/panel-kit";
import { BillingAction } from "./BillingAction";
import { BillingView } from "./BillingView";
import { openPortal } from "./open-portal";
import { readBillingPage } from "./read-billing-page";

/** The billing page: reads the account and invoices, and sends the person to the payment portal on request. */
export function BillingPage() {
  const billing = useResource(readBillingPage);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function managePayment() {
    setBusy(true);
    setFailure(null);
    const answer = await openPortal();
    if (answer.ok) {
      window.location.assign(answer.url);
      return;
    }
    setBusy(false);
    setFailure(answer.error);
  }

  const account = billing.state === "ready" ? billing.data.account : null;
  return (
    <PageLayout title="Billing" description="Your plan, usage and invoices." actions={<BillingAction account={account} busy={busy} onManagePayment={() => void managePayment()} />}>
      <ResourceView resource={billing} loadingLabel="Loading billing" errorTitle="Could not read your billing" errorMessage="Check your connection, then try again.">
        {(data) => <BillingView data={data} failure={failure} />}
      </ResourceView>
    </PageLayout>
  );
}
