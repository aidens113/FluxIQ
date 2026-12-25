"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { RouterStatusResponse, UpdateRouterSettingsRequest } from "fluxiq/secret-keys";
import { Button, InlineNotice } from "../../panel-kit";
import {
  ROUTER_PAID_POLICY_OPTIONS,
  ROUTER_PREFER_OPTIONS,
  ROUTER_ROLE_DEFINITIONS,
  groupedCatalogProviders,
  modelsOfProvider,
  withEndpointOverride,
  withRoleRoute,
  type RouterOverrideChoice,
  type RouterPaidPolicy,
  type RouterPrefer,
  type RouterRole,
  type RouterSettings
} from "../model";
import { EndpointHealthTable } from "./EndpointHealthTable";

/**
 * Inline MeritRouter controls living right inside `/settings#assistant-model`: paid policy, routing preference,
 * sticky/fallback/timeout/auto-probe settings, per-role assignments (`assistant`, `builder`, `judge`, `teacher`,
 * `goal_compiler`), and the endpoint health/override table.
 */
export function ModelRoutingControls(props: {
  routerStatus: RouterStatusResponse | null | undefined;
  routerError?: string | undefined;
  readOnly: boolean;
  onSaveSettings?: ((patch: UpdateRouterSettingsRequest) => Promise<string>) | undefined;
  onProbeEndpoints?: ((force?: boolean) => Promise<string>) | undefined;
}) {
  const { routerStatus, readOnly } = props;
  const [draft, setDraft] = useState<RouterSettings | null>(routerStatus?.settings ?? null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const catalogGroups = groupedCatalogProviders();

  useEffect(() => {
    if (routerStatus?.settings) setDraft(routerStatus.settings);
  }, [routerStatus?.settings]);

  if (props.routerError && !routerStatus) {
    return <InlineNotice tone="warning" message={`Routing controls are unavailable: ${props.routerError}`} />;
  }
  if (!routerStatus || !draft) return null;

  async function savePatch(patch: UpdateRouterSettingsRequest, done = "Routing settings saved.") {
    if (!props.onSaveSettings) return;
    setBusy(true);
    setError("");
    setStatus("");
    const failure = await props.onSaveSettings(patch);
    setBusy(false);
    if (failure) setError(failure);
    else setStatus(done);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    void savePatch({
      enabled: draft.enabled,
      paidPolicy: draft.paidPolicy,
      prefer: draft.prefer,
      stickyEndpoints: draft.stickyEndpoints,
      maxEndpointFallbacks: draft.maxEndpointFallbacks,
      maxPaidAttempts: draft.maxPaidAttempts,
      attemptTimeoutMs: draft.attemptTimeoutMs,
      autoProbe: draft.autoProbe,
      roleRoutes: draft.roleRoutes
    });
  }

  function handleOverride(endpointId: string, mode: RouterOverrideChoice) {
    if (!draft) return;
    const overrides = withEndpointOverride(draft.overrides, endpointId, mode);
    setDraft({ ...draft, overrides });
    void savePatch({ overrides }, `Updated override for ${endpointId}.`);
  }

  function handleProbe() {
    if (!props.onProbeEndpoints) return;
    setBusy(true);
    setError("");
    setStatus("Probing endpoints…");
    void props.onProbeEndpoints(true).then((failure) => {
      setBusy(false);
      if (failure) {
        setStatus("");
        setError(failure);
      } else {
        setStatus("Endpoint probe complete.");
      }
    });
  }

  function updateRole(role: RouterRole, patch: { provider?: string; model?: string; paidPolicy?: string }) {
    if (!draft) return;
    const roleRoutes = withRoleRoute(draft.roleRoutes, role, {
      ...(patch.provider !== undefined ? { provider: patch.provider ? (patch.provider as NonNullable<RouterSettings["roleRoutes"][RouterRole]>["provider"]) : undefined } : {}),
      ...(patch.model !== undefined ? { model: patch.model } : {}),
      ...(patch.paidPolicy !== undefined ? { paidPolicy: patch.paidPolicy ? (patch.paidPolicy as RouterPaidPolicy) : undefined } : {})
    });
    setDraft({ ...draft, roleRoutes });
  }

  return (
    <div className="settings-routing" id="model-routing">
      <form className="settings-routing-form" aria-label="Model routing policy" onSubmit={submit}>
        <h3>Routing &amp; failover</h3>
        <div className="settings-router-grid">
          <label className="field">
            <span className="field-label">Paid policy</span>
            <select
              aria-label="Paid policy"
              value={draft.paidPolicy}
              disabled={readOnly || busy}
              onChange={(event) => setDraft({ ...draft, paidPolicy: event.target.value as RouterPaidPolicy })}
            >
              {ROUTER_PAID_POLICY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Routing preference</span>
            <select
              aria-label="Routing preference"
              value={draft.prefer}
              disabled={readOnly || busy}
              onChange={(event) => setDraft({ ...draft, prefer: event.target.value as RouterPrefer })}
            >
              {ROUTER_PREFER_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Max endpoint fallbacks</span>
            <input
              type="number"
              aria-label="Max endpoint fallbacks"
              step={1}
              value={draft.maxEndpointFallbacks}
              disabled={readOnly || busy}
              onChange={(event) => setDraft({ ...draft, maxEndpointFallbacks: Number(event.target.value) })}
            />
          </label>
          <label className="field">
            <span className="field-label">Max paid attempts</span>
            <input
              type="number"
              aria-label="Max paid attempts"
              step={1}
              value={draft.maxPaidAttempts}
              disabled={readOnly || busy}
              onChange={(event) => setDraft({ ...draft, maxPaidAttempts: Number(event.target.value) })}
            />
          </label>
          <label className="field">
            <span className="field-label">Attempt timeout (ms)</span>
            <input
              type="number"
              aria-label="Attempt timeout (ms)"
              step={1000}
              value={draft.attemptTimeoutMs}
              disabled={readOnly || busy}
              onChange={(event) => setDraft({ ...draft, attemptTimeoutMs: Number(event.target.value) })}
            />
          </label>
        </div>

        <div className="settings-routing-flags">
          <label className="settings-inline-check">
            <input type="checkbox" checked={draft.enabled} disabled={readOnly || busy} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} />
            <span>Router enabled</span>
          </label>
          <label className="settings-inline-check">
            <input type="checkbox" checked={draft.stickyEndpoints} disabled={readOnly || busy} onChange={(event) => setDraft({ ...draft, stickyEndpoints: event.target.checked })} />
            <span>Sticky endpoints</span>
          </label>
          <label className="settings-inline-check">
            <input type="checkbox" checked={draft.autoProbe} disabled={readOnly || busy} onChange={(event) => setDraft({ ...draft, autoProbe: event.target.checked })} />
            <span>Auto-probe endpoints</span>
          </label>
        </div>

        <div className="settings-role-routes">
          <h3>Role assignments</h3>
          <p className="settings-muted">Optionally pin a provider, model, or paid policy for each Core role.</p>
          <div className="settings-endpoint-scroll">
            <table className="settings-role-table">
              <thead>
                <tr>
                  <th scope="col">Role</th>
                  <th scope="col">Provider</th>
                  <th scope="col">Model</th>
                  <th scope="col">Paid policy</th>
                </tr>
              </thead>
              <tbody>
                {ROUTER_ROLE_DEFINITIONS.map((role) => {
                  const assignment = draft.roleRoutes[role.id];
                  const models = modelsOfProvider(assignment?.provider, routerStatus.discoveredModels);
                  const listId = `role-models-${role.id}`;
                  return (
                    <tr key={role.id}>
                      <td>
                        <div><strong>{role.label}</strong></div>
                        <div className="settings-muted">{role.description}</div>
                      </td>
                      <td>
                        <select
                          aria-label={`${role.label} provider`}
                          value={assignment?.provider ?? ""}
                          disabled={readOnly || busy}
                          onChange={(event) => updateRole(role.id, { provider: event.target.value, model: "" })}
                        >
                          <option value="">Auto (router)</option>
                          {catalogGroups.map((group) => (
                            <optgroup key={group.id} label={group.label}>
                              {group.entries.map((entry) => (
                                <option key={entry.id} value={entry.id}>{entry.displayName}</option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input
                          type="text"
                          list={models.length > 0 ? listId : undefined}
                          aria-label={`${role.label} model`}
                          value={assignment?.model ?? ""}
                          disabled={readOnly || busy}
                          placeholder="Auto"
                          onChange={(event) => updateRole(role.id, { model: event.target.value })}
                        />
                        {models.length > 0 ? (
                          <datalist id={listId}>
                            {models.map((model) => <option key={model} value={model} />)}
                          </datalist>
                        ) : null}
                      </td>
                      <td>
                        <select
                          aria-label={`${role.label} paid policy`}
                          value={assignment?.paidPolicy ?? ""}
                          disabled={readOnly || busy}
                          onChange={(event) => updateRole(role.id, { paidPolicy: event.target.value })}
                        >
                          <option value="">Inherit</option>
                          {ROUTER_PAID_POLICY_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {error ? <InlineNotice tone="error" message={error} /> : null}
        {!readOnly && props.onSaveSettings ? (
          <div className="settings-actions">
            <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : "Save routing policy"}</Button>
          </div>
        ) : null}
        <p role="status" className="settings-saved">{status}</p>
      </form>

      <EndpointHealthTable
        routerStatus={routerStatus}
        busy={busy}
        readOnly={readOnly}
        onProbeEndpoints={props.onProbeEndpoints ? handleProbe : undefined}
        onOverride={handleOverride}
      />
    </div>
  );
}
