"use client";

import { DataTable, EmptyState, InlineNotice, KeyValue, PageSection, StatusChip } from "../../../../features/panel-kit";
import { cloudBrowsersHeld } from "./cloud-browsers-held";
import { describeBillingState } from "./describe-billing-state";
import { describeInvoiceStatus } from "./describe-invoice-status";
import { formatBytes, formatDate, formatDuration, formatMoney } from "./format";
import { summarizeMonthUsage } from "./summarize-month-usage";
import type { BillingPageData } from "./types";

/** The billing page's sections: the plan's state, what it holds and used this month, and the invoices. */
export function BillingView({ data, failure }: { data: BillingPageData; failure: string | null }) {
  const account = data.account;
  if (account === null) return <EmptyState title="This workspace has no billing of its own" description="Billing is managed by the workspace that pays for it." />;
  const state = describeBillingState(account, data.invoices[0]?.periodEndMs ?? null);
  const month = summarizeMonthUsage(account.usage);
  return (
    <>
      <PageSection title="Plan">
        <p><StatusChip tone={state.tone} label={state.label} /></p>
        <p>{state.sentence}</p>
        {failure ? <InlineNotice tone="error" message={failure} /> : null}
        <KeyValue rows={[
          ["Plan", account.plan?.name ?? "No plan"],
          ["Seats", `${account.seats.used} of ${account.seats.limit} used`],
          ["Cloud browsers held", String(cloudBrowsersHeld(account.grants))]
        ]} />
      </PageSection>
      <PageSection title="This month" description={`Since ${formatDate(account.usage.fromMs)}.`}>
        <KeyValue rows={[
          ["Cloud browser time", formatDuration(month.browserMs)],
          ["Data stored", `${formatBytes(month.storedBytes)} on average`]
        ]} />
      </PageSection>
      <PageSection title="Invoices">
        <DataTable
          label="Invoices"
          columns={["Period", "Amount", "Status", "Invoice"]}
          empty="No invoices yet."
          rowKeys={data.invoices.map((invoice) => invoice.invoiceId)}
          rows={data.invoices.map((invoice) => [
            `${formatDate(invoice.periodStartMs)} to ${formatDate(invoice.periodEndMs)}`,
            formatMoney(invoice.amountDueMinor, invoice.currency),
            describeInvoiceStatus(invoice.status),
            invoice.hostedUrl ? <a href={invoice.hostedUrl} rel="noreferrer" target="_blank">View</a> : invoice.pdfUrl ? <a href={invoice.pdfUrl} rel="noreferrer" target="_blank">PDF</a> : "None"
          ])}
        />
      </PageSection>
    </>
  );
}
