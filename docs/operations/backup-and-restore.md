# Backup And Restore

A FluxIQ server keeps everything in one data root (`FLUXIQ_ROOT`, `/data` in
the container image): accounts and sessions, policies, workspaces, Flows and
recordings, datasets, sealed provider keys, commerce records and
environments. `fluxiq backup` turns that root into one encrypted archive,
restores it into an empty root, and proves the restored root works.
`fluxiq export account` writes one account's own data for that person.

The commands run on the server that holds the root, from the `fluxiq` bin of
the engine package (`packages/fluxiq/dist/server/cli/main.js`). The container
image has it as `/usr/local/bin/fluxiq`.

## What A Backup Holds

- Every file under the root except what is rebuilt or belongs to a running
  server: `.fluxiq/cache`, `.fluxiq/tmp`, `.fluxiq/platform/backup` (the
  status file), the `.fluxiq.owner` claim file, and SQLite's `-wal`, `-shm`
  and `-journal` side files. Every workspace root under `workspaces/` is
  included the same way.
- Every SQLite database, copied through SQLite itself (`VACUUM INTO` on a
  read-only connection), never as raw bytes, so the copy is consistent and
  holds what was still in the write-ahead log.
- The host keyring, when one is named (`--keyring`, or
  `FLUXIQ_SECRET_KEYS_KEYRING_FILE`). The `service` profile keeps its keyring
  outside the root (`/run/secrets/secret_keyring`), so without it the sealed
  keys in the archive could never be opened again. On `local` and
  `self-hosted` the keyring is a file inside the root
  (`.fluxiq/host-secrets/keyring.json`) and is backed up with it. A Windows
  local root's keyring (`keyring.dpapi`) is bound to that Windows account on
  that machine and does not open anywhere else.
- A manifest naming every file with its size and SHA-256.

Not held: a Postgres mirror kept by a cloud data service, which lives outside
the root and has its own backups; Caddy's certificates; the backup key.

## The Archive

One file. A 69-byte header (`FLUXIQBK`, format version 1, the backup key's
id, a salt and a nonce), then the gzipped manifest, files and keyring,
encrypted and authenticated with AES-256-GCM under a key derived from the
backup key (HKDF-SHA256 with the salt); the header is authenticated with it,
and the 16-byte tag ends the file. Any changed, cut or appended byte fails the
whole archive. A different backup key is named as such (`backup.wrong_key`).

## The Backup Key

```sh
fluxiq backup key --out /secure/fluxiq-backup.key
```

A new random 256-bit key, written owner-only and never over an existing file.
The key never goes into an archive. Keep it apart from the archives and off
the server that holds them: whoever holds both holds every account's data and
every sealed key. The commands refuse a key file that group or others can
read. Losing it loses every archive made with it.

## Create

```sh
fluxiq backup create --root /data --key /secure/fluxiq-backup.key \
  --out /backups/fluxiq-$(date +%Y%m%d-%H%M%S).fxbk [--keyring /run/secrets/secret_keyring]
```

- `create` holds the root as a server does, so it is refused
  (`backup.root_in_use`) while a server serves it: stop the server first, and
  every database in the archive is from one moment.
- `--live` backs up a root a server is serving. Each database is still
  copied consistently, but each at its own moment, so records written between
  two copies may refer to each other only one way. Prefer a stopped backup;
  the manifest records which kind it is (`consistency`).
- `--out` must be outside the root and must not exist. Staging copies go in
  an owner-only folder beside it and are removed; the archive appears only
  when complete.

Every attempt, successful or not, writes
`<root>/.fluxiq/platform/backup/status.json` for monitoring:

```json
{ "schema": 1, "lastAttemptAt": "2026-12-07T03:00:00.000Z", "lastSuccessAt": "2026-12-07T03:00:00.000Z", "lastFailure": null }
```

`lastFailure` is `{ "at", "code" }` of the most recent failure and stays after
a later success, so an alert can compare it with `lastSuccessAt`. Alert when
`lastSuccessAt` is older than your backup interval or `null`.

## Restore

```sh
fluxiq backup restore --archive /backups/<file>.fxbk --key /secure/fluxiq-backup.key \
  --root /data [--keyring-out /secure/restored-keyring.json]
```

- The root must be empty or missing (`restore.root_not_empty`); a mounted,
  empty volume is restored in place.
- The whole archive is read and checked (key, tag, every file's hash) before
  anything is written. Files are written owner-only (`0600`, folders `0700`);
  a failure part way removes everything the restore wrote.
- An archive that carries a keyring needs `--keyring-out`, where it is written
  owner-only and never over an existing file. Mount that file as the
  restored server's keyring (`FLUXIQ_SECRET_KEYS_KEYRING_FILE`).
- Restore with the image version that wrote the backup or a newer one.

## Verify

```sh
fluxiq backup verify --root /data [--keyring /secure/restored-keyring.json]
```

Run on a stopped root, after a restore and before the server starts. It
proves, printing counts only and never a value:

- every person can sign in (each sign-in record has its credential and each
  platform account its sign-in identity);
- every sealed provider key opens with the keyring, inside its own workspace
  (a key moved to another workspace does not open);
- every membership names an existing account and workspace, every workspace
  has an owning account, every workspace root under `workspaces/` belongs to
  a known workspace, and every environment record belongs to its tenant.

It exits 0 when every check passed and 1 otherwise, with the first failure's
code in `code` and each failure in `failures` (`code` and `subject`).

## Export One Account

```sh
fluxiq export account --root /data --account <account id> --out /exports/<id>.json
```

Writes the account's profile and memberships and, for each workspace it owns,
its provider keys by name, its projects, Flows and every run's datasets. Never
a key value, a credential hash or a session. Holds the root like `create`, so
stop the server first.

## Machine Codes

Every command prints JSON on stdout: the result, or `{ "ok": false, "code" }`
on failure with the reason on stderr. Exit codes: 0 done, 1 refused or failed,
2 usage.

| Code | Meaning |
| --- | --- |
| `backup.root_missing` | No FluxIQ data at the root. |
| `backup.root_in_use` | A server holds the root; stop it, or use `--live` for `create`. |
| `backup.out_exists`, `backup.out_inside_root` | `--out` exists or is inside the root. |
| `backup.key_missing`, `backup.key_invalid`, `backup.key_not_private`, `backup.key_exists` | The key file is missing, not a key, readable by others, or (for `key`) already there. |
| `backup.keyring_missing`, `backup.keyring_invalid`, `backup.keyring_not_private` | The named keyring file is missing, not a keyring, or readable by others. |
| `backup.sqlite_snapshot_failed`, `backup.unsupported_entry` | A database could not be copied; the root holds a link or special file. |
| `backup.status_unreadable` | The status file exists but cannot be read. |
| `backup.not_an_archive`, `backup.unsupported_format`, `backup.wrong_key`, `backup.archive_invalid` | Not an archive, a newer format, another key, or changed or cut short. |
| `restore.root_not_empty`, `restore.keyring_out_required`, `restore.keyring_out_exists`, `restore.write_failed` | Restore refusals and a failed write (everything written is removed). |
| `verify.root_invalid` | Not a FluxIQ data root. |
| `verify.no_accounts`, `verify.credential_unreadable`, `verify.account_without_identity` | Sign-in would fail. |
| `verify.key_unreadable`, `verify.key_owner_missing`, `verify.key_unopenable` | A sealed key cannot be read, has no owner, or does not open with this keyring here. |
| `verify.membership_dangling`, `verify.workspace_owner_missing`, `verify.workspace_root_orphaned`, `verify.environment_tenant_mismatch` | A record does not belong to its tenant. |
| `export.root_invalid`, `export.account_missing`, `export.out_exists` | Export refusals. |

## In The Container Image

The image sets `FLUXIQ_ROOT=/data`, so `--root` may be left out. Its root
filesystem is read-only and runs as uid 1000, so mount a writable folder for
archives and the key read-only, owned by uid 1000 with mode `0600`:

```sh
compose="docker compose -f deploy/compose/service.compose.yml"
$compose stop fluxiq
$compose run --rm --no-deps \
  -v "$PWD/backups:/backups" -v /secure/fluxiq-backup.key:/run/backup.key:ro \
  fluxiq fluxiq backup create --key /run/backup.key --out /backups/fluxiq-$(date +%Y%m%d-%H%M%S).fxbk
$compose start fluxiq
```

On `service` the keyring comes from `FLUXIQ_SECRET_KEYS_KEYRING_FILE`
(`/run/secrets/secret_keyring`), which the service already sets.

## The Restore Drill

Test a restore before you need one, on a copy, never on the live volume:

1. `backup create` on the stopped server.
2. Restore into a new, empty volume: `backup restore` with `--keyring-out`
   for a `service` archive.
3. `backup verify` on it, with the restored keyring: it must exit 0.
4. Start a server on that volume with that keyring, sign in, and open a
   workspace that has a provider key.

[Self-Hosting](self-hosting.md) shows the same steps with Compose.
