"use client";

import type { RouterStatusResponse } from "fluxiq/secret-keys";
import { Button, StatusChip } from "../../panel-kit";
import {
  ROUTER_OVERRIDE_OPTIONS,
  breakerBadge,
  endpointHealthBadge,
  endpointRowsForStatus,
  formatLatencyMs,
  overrideForEndpoint,
  type RouterOverrideChoice
} from "../model";

/** Circuit-breaker badges and per-endpoint health, latency, learned token ceiling, and override toggles. */
export function EndpointHealthTable(props: {
  routerStatus: RouterStatusResponse;
  busy: boolean;
  readOnly: boolean;
  onProbeEndpoints?: (() => void) | undefined;
  onOverride(endpointId: string, mode: RouterOverrideChoice): void;
}) {
  const rows = endpointRowsForStatus(props.routerStatus);
  const breakers = props.routerStatus.circuitBreakers;
  const overrides = props.routerStatus.settings.overrides;

  return (
    <div className="settings-endpoint-health">
      <div className="settings-endpoint-head">
        <div>
          <h3>Endpoint health &amp; overrides</h3>
          <p className="settings-muted">Latency, circuit breakers, learned payload limits, and per-endpoint routing overrides.</p>
        </div>
        {props.onProbeEndpoints && !props.readOnly ? (
          <Button disabled={props.busy} onClick={props.onProbeEndpoints}>Probe endpoints</Button>
        ) : null}
      </div>

      {breakers.length > 0 ? (
        <div className="settings-breakers" role="list" aria-label="Circuit breakers">
          {breakers.map((breaker) => {
            const badge = breakerBadge(breaker.state);
            return (
              <span key={breaker.provider} role="listitem" className="settings-breaker-chip">
                <span>{breaker.provider}</span>
                <StatusChip tone={badge.tone} label={badge.label} />
                {breaker.failures > 0 ? <span className="settings-muted">{breaker.failures} fail</span> : null}
              </span>
            );
          })}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <p className="settings-muted">No endpoints are active yet. Add an AI key above or discover models to inspect endpoint health.</p>
      ) : (
        <div className="settings-endpoint-scroll">
          <table className="settings-endpoint-table">
            <thead>
              <tr>
                <th scope="col">Endpoint</th>
                <th scope="col">Status</th>
                <th scope="col">Latency</th>
                <th scope="col">Counts</th>
                <th scope="col">Override</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const badge = endpointHealthBadge(row.health?.status ?? "untested");
                const mode = overrideForEndpoint(overrides, row.endpointId);
                return (
                  <tr key={row.endpointId}>
                    <td>
                      <div className="settings-endpoint-id">{row.endpointId}</div>
                      {row.health?.maxInputTokens ? (
                        <div className="settings-muted">max {row.health.maxInputTokens.toLocaleString()} input tokens</div>
                      ) : null}
                      {row.health?.lastError ? (
                        <div className="settings-key-error">{row.health.lastError}</div>
                      ) : null}
                    </td>
                    <td><StatusChip tone={badge.tone} label={badge.label} /></td>
                    <td>
                      {row.health ? `${formatLatencyMs(row.health.avgLatencyMs)} avg` : "—"}
                      {row.health?.lastLatencyMs !== null && row.health?.lastLatencyMs !== undefined ? (
                        <div className="settings-muted">{formatLatencyMs(row.health.lastLatencyMs)} last</div>
                      ) : null}
                    </td>
                    <td>
                      {row.health ? `${row.health.successCount} ok / ${row.health.failureCount} fail` : "—"}
                    </td>
                    <td>
                      {props.readOnly ? (
                        <span>{ROUTER_OVERRIDE_OPTIONS.find((opt) => opt.value === mode)?.label ?? "Default"}</span>
                      ) : (
                        <select
                          aria-label={`Override for ${row.endpointId}`}
                          value={mode}
                          disabled={props.busy}
                          onChange={(event) => props.onOverride(row.endpointId, event.target.value as RouterOverrideChoice)}
                        >
                          {ROUTER_OVERRIDE_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </select>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
