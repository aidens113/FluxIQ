"use client";

import { useState } from "react";
import { PageLayout, ResourceView, useResource } from "../../../../features/panel-kit";
import { currentMonthKey } from "./current-month-key";
import { formatMonth } from "./format";
import { readSpending } from "./read-spending";
import { readUsage } from "./read-usage";
import { SpendingSection } from "./SpendingSection";
import { UsageMonthPicker } from "./UsageMonthPicker";
import { UsageView } from "./UsageView";

/** The usage page: a month's estimated model cost, and spending limits for people allowed to set them. */
export function UsagePage() {
  const [thisMonth] = useState(() => currentMonthKey(Date.now()));
  const [month, setMonth] = useState(thisMonth);
  const usage = useResource((signal) => readUsage(month, signal), { key: month });
  const spending = useResource((signal) => readSpending(month, signal), { key: month });
  return (
    <PageLayout title="Usage" description={`Estimated model cost for ${formatMonth(month)}.`} actions={<UsageMonthPicker month={month} max={thisMonth} onChange={setMonth} />}>
      <ResourceView resource={usage} loadingLabel="Loading usage" errorTitle="Could not read your usage" errorMessage="Check your connection, then try again.">
        {(data) => <UsageView usage={data} />}
      </ResourceView>
      <ResourceView resource={spending} loadingLabel="Loading spending limits" errorTitle="Could not read your spending limits" errorMessage="Check your connection, then try again.">
        {(data) => data === null ? null : <SpendingSection spending={data} onChanged={() => { if (spending.state === "ready") spending.retry?.(); }} />}
      </ResourceView>
    </PageLayout>
  );
}
