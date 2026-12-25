"use client";

import { useState, type FormEvent } from "react";
import { Button, InlineNotice } from "../../panel-kit";
import {
  ROUTER_API_KIND_OPTIONS,
  ROUTER_BILLING_CLASS_OPTIONS,
  type KeyRow,
  type RouterApiKind,
  type RouterBillingClass,
  type RouterKeyMeta
} from "../model";

function parseOptionalInt(raw: string, label: string): { ok: true; value: number | undefined } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: undefined };
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0) return { ok: false, error: `${label} must be a whole number.` };
  return { ok: true, value: parsed };
}

/** Inline MeritRouter scheduling metadata editor for one saved key (priority, billing class, quota group, limits, endpoint overrides). */
export function KeyRouterMetaForm(props: {
  row: KeyRow;
  onSave(meta: RouterKeyMeta): Promise<string>;
  onCancel(): void;
}) {
  const existing = props.row.routerMeta;
  const [billingClass, setBillingClass] = useState<RouterBillingClass>(existing?.billingClass ?? props.row.billingClass ?? "paid");
  const [priority, setPriority] = useState(existing?.priority !== undefined ? String(existing.priority) : "");
  const [quotaGroup, setQuotaGroup] = useState(existing?.quotaGroup ?? "");
  const [rpmLimit, setRpmLimit] = useState(existing?.rpmLimit !== undefined ? String(existing.rpmLimit) : "");
  const [rpdLimit, setRpdLimit] = useState(existing?.rpdLimit !== undefined ? String(existing.rpdLimit) : "");
  const [freeOnly, setFreeOnly] = useState(existing?.freeOnly === true);
  const [accountId, setAccountId] = useState(existing?.accountId ?? "");
  const [baseUrl, setBaseUrl] = useState(existing?.baseUrl ?? "");
  const [apiKind, setApiKind] = useState<RouterApiKind>(existing?.apiKind ?? "openai_compatible");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const pPriority = parseOptionalInt(priority, "Priority");
    if (!pPriority.ok) return setError(pPriority.error);
    const pRpm = parseOptionalInt(rpmLimit, "RPM limit");
    if (!pRpm.ok) return setError(pRpm.error);
    const pRpd = parseOptionalInt(rpdLimit, "RPD limit");
    if (!pRpd.ok) return setError(pRpd.error);
    if (pRpm.value === 0) return setError("RPM limit must be blank or at least 1.");
    if (pRpd.value === 0) return setError("RPD limit must be blank or at least 1.");

    const meta: RouterKeyMeta = {
      billingClass,
      freeOnly,
      ...(pPriority.value !== undefined ? { priority: pPriority.value } : {}),
      ...(quotaGroup.trim() ? { quotaGroup: quotaGroup.trim() } : {}),
      ...(pRpm.value !== undefined ? { rpmLimit: pRpm.value } : {}),
      ...(pRpd.value !== undefined ? { rpdLimit: pRpd.value } : {}),
      ...(props.row.requiresAccountId && accountId.trim() ? { accountId: accountId.trim() } : {}),
      ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
      ...(props.row.providerId === "custom" ? { apiKind } : {})
    };
    setPending(true);
    setError("");
    const failure = await props.onSave(meta);
    setPending(false);
    if (failure) setError(failure);
  }

  return (
    <form className="settings-router-meta" aria-label={`Routing settings for ${props.row.name}`} onSubmit={(event) => void submit(event)}>
      <p>Routing settings for &ldquo;{props.row.name}&rdquo; ({props.row.provider}). Lower priority runs first.</p>
      <div className="settings-router-grid">
        <label className="field">
          <span className="field-label">Billing class</span>
          <select value={billingClass} disabled={pending} onChange={(event) => setBillingClass(event.target.value as RouterBillingClass)}>
            {ROUTER_BILLING_CLASS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Priority</span>
          <input type="number" step={1} value={priority} disabled={pending} placeholder="100" onChange={(event) => setPriority(event.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Quota group</span>
          <input type="text" value={quotaGroup} disabled={pending} placeholder="Optional shared bucket" onChange={(event) => setQuotaGroup(event.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">RPM limit</span>
          <input type="number" step={1} value={rpmLimit} disabled={pending} placeholder="No limit" onChange={(event) => setRpmLimit(event.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">RPD limit</span>
          <input type="number" step={1} value={rpdLimit} disabled={pending} placeholder="No limit" onChange={(event) => setRpdLimit(event.target.value)} />
        </label>
        {props.row.requiresAccountId ? (
          <label className="field">
            <span className="field-label">Account ID</span>
            <input type="text" value={accountId} disabled={pending} placeholder="Provider account ID" onChange={(event) => setAccountId(event.target.value)} />
          </label>
        ) : null}
        {props.row.isLocalOrCustom || existing?.baseUrl ? (
          <label className="field">
            <span className="field-label">Base URL</span>
            <input type="url" value={baseUrl} disabled={pending} placeholder="Endpoint base URL" onChange={(event) => setBaseUrl(event.target.value)} />
          </label>
        ) : null}
        {props.row.providerId === "custom" ? (
          <label className="field">
            <span className="field-label">API format</span>
            <select value={apiKind} disabled={pending} onChange={(event) => setApiKind(event.target.value as RouterApiKind)}>
              {ROUTER_API_KIND_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        ) : null}
      </div>
      <label className="settings-inline-check">
        <input type="checkbox" checked={freeOnly} disabled={pending} onChange={(event) => setFreeOnly(event.target.checked)} />
        <span>Use this key for free-tier models only</span>
      </label>
      {error ? <InlineNotice tone="error" message={error} /> : null}
      <div className="settings-actions">
        <Button type="submit" variant="primary" disabled={pending}>{pending ? "Saving…" : "Save routing"}</Button>
        <Button disabled={pending} onClick={props.onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
