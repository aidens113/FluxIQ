# Authenticating

Every client reaches FluxNodes through the same HTTP API, `/api/fluxnode/v1`. Who a call acts as
depends on where it is served and what credential it carries. This page covers both servers and
the three credentials. For connecting from code, see [connecting the SDK](../reference/sdk-connect.md);
for the endpoints themselves, see the [HTTP API](../reference/http-api.md).

## Two servers, one API

| Server | Who a call acts as | Credential |
| --- | --- | --- |
| The local engine (`fluxiq dev`), open mode | The local owner, who sees every run | None. The call must come from this computer (below). |
| The web panel, `/api/fluxnode/v1/...` | The person the credential proves | An API key, a paired client's token, or the panel's sign-in |

Open mode is unchanged and stays loopback only. The local engine accepts a call only when it comes
from a loopback address, names `localhost`, `127.0.0.1` or `[::1]` as its host, carries no `Origin`
and no cross-site `Sec-Fetch-Site`, names its program in a `FluxIQ-Client` header, and posts JSON.

The panel never grants the local owner. Every call there acts as one person.

## The three credentials

A client's connection names one of these (`FluxIQServerConnection.credential`).

| Credential | Sent as | Proved by | Acts as |
| --- | --- | --- | --- |
| `api-key` | `Authorization: Bearer fxs1.…` | The key session the SDK got from the signed key exchange (`POST /api/keys/session`). The key must be enrolled and not revoked, and its person must still belong to its workspace. | The key's person, with their own role |
| `paired-client` | `Authorization: Bearer <token>` | The client gateway's pairing, approved by a person. A revoked pairing, or a person who was disabled or removed, is refused. | The person who approved the pairing, with the paired client's narrowed permissions |
| `panel-session` | The panel's sign-in cookie, sent by the browser | The person's live panel session, from the panel's own origin (below) | The signed-in person |

A call that carries a bearer token is decided by that token alone. A cookie the same call also
carries is not read. A web page on another site cannot add an `Authorization` header without a
cross-origin preflight, which the panel never approves, so a bearer call cannot be forged by a
browser.

### The panel's sign-in must come from the panel

A call made with the panel's cookie must come from the panel's own origin. The check compares the
origin; it does not refuse every `Origin`.

- An `Origin` header, when sent, must equal the panel's origin exactly.
- A `Sec-Fetch-Site` header, when sent, must be `same-origin`. A read may also be `none` (a person
  opening the address themselves).
- A write (`POST`) must carry one of the two. A cookie write with neither is refused.

The panel's origin is its configured public origin on a public server. On a local install it is
the address the request was made to, so `localhost` and `127.0.0.1` both work.

From a web page, connect with `url: location.origin` and the `panel-session` credential. Every
`POST` must be JSON, which a cross-site form cannot send.

## What a person sees

A person sees and controls only the runs they started. Another person's run answers `unknown_run`,
the same as a run that does not exist: reading it, following its events, answering it, stopping
it, taking it over or handing it back, and listing runs. A person's model calls are paid by their
own key, through the credential they started the run with: their signed-in session, the paired
client's session, or the API key's session.

An API key's run is paid through the key session the call proved, named by the digest the server
keeps of it and never by the bearer. Each time the run needs the person's model key, the server
proves that session again. The key pays only while the key and the session are unrevoked and
unexpired, the person may still use the key's workspace, and the key belongs to the workspace the
run is in. Once the session ends, the run's next model call waits for setup (below).

## Which workspace

The server picks the workspace from the credential, never from the request:

- a panel sign-in uses the workspace that session belongs to;
- a paired client uses the workspace and domain its pairing bound;
- an API key uses the one workspace it was enrolled for.

Each workspace has its own FluxNode service, so runs never cross workspaces.

## Permissions

Each endpoint is decided by IAM for the person, the same for every credential. The resource is the
workspace; whose run it is, is the FluxNode service's own check (above).

| Endpoint | Action | Permission |
| --- | --- | --- |
| `POST specs` | `studio:CreateFluxNodeSpec` | `flows.write` |
| `POST runs` | `studio:CreateFluxNodeRun` | `runtime.control` |
| `GET runs` | `studio:ListFluxNodeRuns` | `programs.read` |
| `GET runs/{runId}` | `studio:GetFluxNodeRun` | `programs.read` |
| `GET runs/{runId}/events` | `studio:FollowFluxNodeRun` | `programs.read` |
| `POST runs/{runId}/answers` | `studio:AnswerFluxNodeRun` | `runtime.control` |
| `POST runs/{runId}/stop` | `studio:StopFluxNodeRun` | `runtime.control` |
| `POST runs/{runId}/control` | `studio:ControlFluxNodeRun` | `runtime.control` |
| `POST fluxnodes/{name}/export` | `studio:ExportFluxNodeFlow` | `flows.write` |
| `GET runs/{runId}/evidence` | `studio:GetFluxNodeRunEvidence` | `programs.read` |
| `POST flows/export` | `studio:ExportFluxNodeFlowById` | `flows.write` |
| `POST flows/import` | `studio:ImportFluxNodeFlow` | `flows.write` |

On a local or self-hosted server these are decided by the person's role permissions. On the hosted
service they are decided by the person's policies:

- The member policy (`FluxIQUserAccess`) grants, on the person's workspace and from any credential,
  every action above except `studio:ImportFluxNodeFlow`. That lets a member reach FluxNode runs at
  all; which runs is still the FluxNode service's check, so a member reaches only their own.
- The read-only policy (`ReadOnlyAccess`) grants the four reads: listing, reading and following runs,
  and reading a run's evidence.
- Every action is in the IAM action catalog, so the policy editor and the simulator list it.

## Refusals

Every refusal has the API's error body, `{ "error": { "code", "message" } }`. No `Access-Control-*`
header is ever sent.

| Status | Code | When |
| --- | --- | --- |
| 401 | `unauthenticated` | No credential; or the key, token or sign-in is unknown, revoked or expired; or the person was disabled |
| 403 | `forbidden` | A sign-in call from another origin, or a permission the person does not hold |
| 503 | `internal` | The server could not check the credential or the decision (for example, the key store did not answer) |

A stream of a run's events ends at its next event once the person's credential or permission no
longer stands. Reconnect with `Last-Event-ID` after signing in again.

## Current limits

- **An API key's run pays only while its key session lasts.** Key sessions last an hour by default
  (between fifteen minutes and twelve hours, as the server is configured). The run keeps the session
  it was started with, so a run still working when that session expires waits for setup at its
  next model call (`waiting_for_person`, `waitingReason: "setup"`, with a resume handle), as a panel
  run does when its sign-in ends. A saved Flow that replays without the model is not affected.
- **Members cannot import a Flow.** On the hosted service the member policy does not grant
  `studio:ImportFluxNodeFlow`; a policy that grants it, or an administrator, can.

## The panel's offline settings

Saving recordings and running the offline engine are on by default. The panel keeps one pair of
values for the workspace and one per project. They are read and set at `/api/panel/offline-settings`
with the panel's sign-in only:

- `GET` returns the workspace's pair. With `?projectId=`, it also returns that project's pair and
  what an attempt there resolves every layer to (`value` and `setBy`).
- `POST {"scope": "workspace", "recordings"?, "offlineEngine"?}` sets the workspace's pair. It needs
  `programs.write` on the workspace.
- `POST {"scope": "project", "projectId", "recordings"?, "offlineEngine"?}` sets one project's pair.
  It needs `flows.write` on that project.

Each value is `true`, `false`, or `null` to leave it to the layers below. A value left out is
unchanged.
