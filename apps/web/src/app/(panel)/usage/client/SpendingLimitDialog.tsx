"use client";

import { useState } from "react";
import { Button, Field, InlineNotice, Modal } from "../../../../features/panel-kit";
import { parseLimitForm } from "./parse-limit-form";
import type { LimitFormValues, SpendingLimitChange, SpendingLimitView } from "./types";

/** Adds a spending limit, or changes the amount of `limit`. `onSave` answers the sentence why not, or null when it saved. */
export function SpendingLimitDialog(props: { limit: SpendingLimitView | null; onSave(change: SpendingLimitChange): Promise<string | null>; onClose(): void }) {
  const [values, setValues] = useState<LimitFormValues>({ keyId: "", scopeKind: "team", scopeId: "", amount: props.limit === null ? "" : String(props.limit.monthlyLimitUsd) });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editing = props.limit !== null;

  async function save() {
    const parsed = parseLimitForm(values, props.limit?.limitId ?? null);
    if (!parsed.ok) return setProblem(parsed.error);
    setBusy(true);
    setProblem(null);
    const refusal = await props.onSave(parsed.change);
    setBusy(false);
    if (refusal !== null) setProblem(refusal);
  }

  return (
    <Modal title={editing ? "Change spending limit" : "Add a spending limit"} description="The most a team or a person can spend on model calls in a month." busy={busy} onClose={props.onClose}>
      {editing ? null : (
        <>
          <Field label="Model key" hint="The ID of the model key this limit counts.">
            <input type="text" value={values.keyId} onChange={(event) => setValues({ ...values, keyId: event.target.value })} />
          </Field>
          <Field label="Applies to">
            <select value={values.scopeKind} onChange={(event) => setValues({ ...values, scopeKind: event.target.value === "person" ? "person" : "team" })}>
              <option value="team">A team</option>
              <option value="person">A person</option>
            </select>
          </Field>
          <Field label={values.scopeKind === "team" ? "Team" : "Person"} hint={values.scopeKind === "team" ? "The team's ID." : "The person's user ID."}>
            <input type="text" value={values.scopeId} onChange={(event) => setValues({ ...values, scopeId: event.target.value })} />
          </Field>
        </>
      )}
      <Field label="Monthly limit in US dollars">
        <input inputMode="decimal" min="0" step="any" type="number" value={values.amount} onChange={(event) => setValues({ ...values, amount: event.target.value })} />
      </Field>
      {problem ? <InlineNotice tone="error" message={problem} /> : null}
      <div className="modal-actions">
        <Button disabled={busy} onClick={props.onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => void save()}>Save limit</Button>
      </div>
    </Modal>
  );
}
