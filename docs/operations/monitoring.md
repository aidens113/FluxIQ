# Monitoring

`GET /api/monitoring` gives an operator's external monitor the facts that `/api/health` (the process answers)
and `/api/ready` (the runtime can serve) do not: stuck work, queue age, missing heartbeats, low disk, backup
failure and paid resources nobody owns. It answers fixed words and counts only: never a path, id, key,
cookie, token or recorded page data.

## Turning it on

The route does not exist (404) unless `FLUXIQ_MONITORING_TOKEN_FILE` names a file holding one token. The
monitor sends `Authorization: Bearer <token>`; the comparison is constant time and the token is never
logged. A missing, wrong or malformed header is `401`. A token file that cannot be read or is empty is `503`
with `reason: "token_unavailable"`. The file is read on every request, so a token rotates without a restart.
Like `/api/ready`, the route reads the host root without creating a runtime.

## The answer

```json
{ "status": "ok | degraded | failing", "alerts": [{ "kind": "disk_low", "severity": "warning", "since": "2026-12-07T10:00:00.000Z", "code": "free_space_low", "count": 2 }] }
```

`failing` when any alert is `critical`, `degraded` when there are only `warning` alerts, `ok` otherwise.
`since` is when the condition began as far as its source can tell (the disk alert, which has no history,
uses the time of the check). `count` appears only where a kind counts things. A probe whose source is
absent on this deployment is *not configured* and raises nothing; a probe that throws is itself a
`probe_failed` warning on its kind.

## Alerts

| Kind | Code (severity) | Source today | Raised when |
| --- | --- | --- | --- |
| `environment_transition_stuck` | `state_differs_too_long` (critical) | not configured | an environment record's desired and observed state differ for longer than the threshold |
| `queue_age` | `oldest_work_waiting_too_long` (warning) | not configured | the oldest waiting automation work is older than the threshold |
| `heartbeat_missing` | `owner_not_renewing` (critical), `clients_not_reporting` (warning, with count) | the data-root owner file's modification time; clients not configured | the owner has not renewed its claim, or enrolled environment clients stopped reporting |
| `disk_low` | `free_space_low` (warning), `free_space_critical` (critical) | free space of the volume holding the FluxIQ directory | free space falls under the percentages below |
| `backup_failed` | the worker's short failure code (critical), `status_unreadable` (warning) | `<FluxIQ dir>/platform/backup/status.json` | the latest attempt failed after the last success, or the status file cannot be used |
| `backup_stale` | `no_recent_success` (warning), `never_succeeded` (critical) | the same file | no success within the threshold |
| `orphaned_paid_resource` | `unowned_resources_found` (critical, with count) | not configured until a driver's `findOrphans()` is wired | a provider holds resources no environment record owns |

A backup status file is `{ "schema": 1, "lastAttemptAt", "lastSuccessAt" | null, "lastFailure": { "at", "code" } | null }`.
No file means no backup worker, so the backup probe is not configured. A failure code is passed on only when
it is lowercase letters, digits, `_`, `.` or `-` (48 characters at most); anything else reads `unknown`.

Four sources are not wired in this change (environment update times are not exposed by the store, there is
no queue source, enrolled clients' heartbeats and the VM driver's orphan search need the runtime). They are
the `overrides` of `createMonitoringProbes` in `apps/web/src/app/api/monitoring/server/`.

## Thresholds

Thresholds decide when to alert and never limit work. An unset or non-positive value keeps the default.

| Variable | Default |
| --- | --- |
| `FLUXIQ_MONITORING_TRANSITION_STUCK_MS` | 600000 (10 minutes) |
| `FLUXIQ_MONITORING_QUEUE_AGE_MS` | 900000 (15 minutes) |
| `FLUXIQ_MONITORING_OWNER_HEARTBEAT_MS` | 60000 (the owner renews every 5 seconds) |
| `FLUXIQ_MONITORING_CLIENT_HEARTBEAT_MS` | 120000 |
| `FLUXIQ_MONITORING_DISK_WARN_FREE_PERCENT` | 15 |
| `FLUXIQ_MONITORING_DISK_CRITICAL_FREE_PERCENT` | 5 |
| `FLUXIQ_MONITORING_BACKUP_STALE_MS` | 93600000 (26 hours) |

## Logs

Each alert's raise and clear is one line, carrying its kind and code only: `monitoring alert raised
kind=disk_low code=free_space_low` and `monitoring alert cleared kind=... code=...`. Lines are written when
the route is polled, so poll it at least once a minute.

## Responding

- `owner_not_renewing`: the process holding the data root is paused or gone; check the process before any
  other fix, because a second process taking the root stops this one.
- `disk_low`: free space on the volume; the monitor's page should reach a person before `free_space_critical`.
- `backup_failed` / `backup_stale`: read the backup worker's own log for the code's cause; do not delete
  the status file to clear the alert.
- `orphaned_paid_resource`: resources are costing money with no owner; list them with the driver and release
  them.
