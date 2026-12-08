"use client";

import { useState } from "react";
import { AlertDialog, Button, DataTable, PageSection } from "../../../../features/panel-kit";
import { changeSpendingLimit } from "./change-spending-limit";
import { describeScope } from "./describe-scope";
import { formatUsd } from "./format";
import { SpendingLimitDialog } from "./SpendingLimitDialog";
import type { SpendingAnswer, SpendingLimitChange, SpendingLimitView } from "./types";

/** The spending limits with this month's use, and the estimated spend by team. Only for people the spending route allows. */
export function SpendingSection(props: { spending: SpendingAnswer; onChanged(): void }) {
  const { spending } = props;
  const [dialog, setDialog] = useState<{ limit: SpendingLimitView | null } | null>(null);
  const [removing, setRemoving] = useState<SpendingLimitView | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  async function save(change: SpendingLimitChange): Promise<string | null> {
    const answer = await changeSpendingLimit(change);
    if (!answer.ok) return answer.error;
    setDialog(null);
    props.onChanged();
    return null;
  }

  async function remove(limit: SpendingLimitView) {
    setRemoveBusy(true);
    await changeSpendingLimit({ kind: "remove", limitId: limit.limitId });
    setRemoveBusy(false);
    setRemoving(null);
    props.onChanged();
  }

  return (
    <>
      <PageSection title="Spending limits" description="The most each team or person can spend on model calls in a month. Amounts used are estimates." actions={<Button onClick={() => setDialog({ limit: null })}>Add a limit</Button>}>
        <DataTable
          label="Spending limits"
          columns={["Applies to", "Model key", "Used this month", "Monthly limit", ""]}
          empty="No spending limits yet."
          rowKeys={spending.limits.map((limit) => limit.limitId)}
          rows={spending.limits.map((limit) => [
            describeScope(limit.scope),
            limit.keyId,
            `${formatUsd(limit.usedUsd)} (estimated)`,
            formatUsd(limit.monthlyLimitUsd),
            <span key="actions"><Button size="compact" onClick={() => setDialog({ limit })}>Change</Button> <Button size="compact" variant="danger" onClick={() => setRemoving(limit)}>Remove</Button></span>
          ])}
        />
      </PageSection>
      <PageSection title="Usage by team" description="Estimated model spend this month. Held means reserved for calls still running.">
        <DataTable
          label="Estimated spend by team"
          columns={["Team", "Estimated spend", "Held"]}
          empty="No spend this month."
          rowKeys={spending.byTeam.map((team) => team.teamId ?? "no-team")}
          rows={spending.byTeam.map((team) => [team.teamId === null ? "People in no team" : `Team ${team.teamId}`, formatUsd(team.settledUsd), formatUsd(team.reservedUsd)])}
        />
      </PageSection>
      {dialog ? <SpendingLimitDialog limit={dialog.limit} onSave={save} onClose={() => setDialog(null)} /> : null}
      {removing ? <AlertDialog danger busy={removeBusy} title="Remove this spending limit?" description="Calls count against no limit for this team or person afterwards." objectLabel={describeScope(removing.scope)} confirmLabel="Remove limit" onCancel={() => setRemoving(null)} onConfirm={() => void remove(removing)} /> : null}
    </>
  );
}
