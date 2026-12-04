# Managed hosts

`fluxiq dev` serves the engine without the web panel. A configured launcher can
start isolated external execution hosts alongside its gateway and program API:

```text
fluxiq dev --browsers 2 --browser-host <launcher-module>
```

The compatibility flags name browsers; the server's launcher and lease contracts
remain neutral. Core loads the module explicitly, from `--browser-host` or
`FLUXIQ_BROWSER_HOST`, and never imports a downstream implementation. The module
exports a `FluxIQHostLauncher` or `createFluxIQHostLauncher(environment)` through
the types in `fluxiq/server`. `--headless` selects an invisible host where its
implementation supports that. `--browser-profile <name>` requests retained named
state; omission requests fresh state removed when the host ends.

## Enrolment and authority

Only in-process engine code mints one-use enrolment tickets. A launcher passes a
ticket to its client in memory. Tickets are domain-bound, expire, supersede the
previous ticket for that host, and never enter argv, environment, URLs, storage,
trace or audit. Redemption grants the same durable, rotating gateway trust as
pairing, with a Core-owned `managedHostId`. A refused ticket closes the session
and never falls back to asking a person to pair.

Managed trust authenticates a service identity. It does not manufacture a person
in Identity Access or inherit a person's role. A browser's own hello metadata
cannot claim this identity. A person-paired client still requires its approving
person to be enabled and to have a role.

While a FluxNode leaf runs, its host pool holds a strict resource lease and binds
the managed gateway session to that run's project and domain. The binding is
process-local and requires both active stored trust and a live scheduler lease.
Stop, release, disconnect or trust revocation removes its authority. A pipeline
controller holds no host while its child calls acquire theirs.

The server creates a service IAM principal with a policy restricted to reading
the run's capture policy/context, uploading artifacts to that client's own trace,
and uploading state images to the leased project. It has no panel, chat, key or
authoring authority. IAM still evaluates source policies, guardrails, session
policies and permission boundaries; source failures deny access. Machine policies
are compiled per request, so a previous lease's project cannot remain in a cache.

The headless listener mounts managed context, trace-artifact and state-image
uploads. It reads only that client's own session, never a workspace session list,
and a first-project request returns the current run's binding without creating a
person's project. Upload intake is shared with the web panel. Person and cookie
authorization remain in the Next adapters; managed uploads recheck token, lease
and IAM after the asynchronous body read and before writing.

## Dedicated environments of the hosted service

On the hosted service a paying customer's dedicated browser is an environment
([dedicated browser environments](./dedicated-browser-environments.md)) whose
runner is a managed host of that customer's own tenant gateway, never of the
`fluxiq dev --browsers` pool. Its enrolment ticket is minted by its tenant's
gateway for the environment's workspace and id, and its trust routes only while
the environment is recorded as owned by that workspace and desired `running`.
What may allocate one is commerce, not the pool: the controller asks cloud
admission, which admits a new environment only while the account holds fewer
dedicated browsers than its paid plan's counted grants allow. A lapsed plan
refuses new ones and stops none. The web server composes this
(`getHostedEnvironmentController`) only when it bills; local and self-hosted
servers keep the pool described above. On a local rehearsal the runner is a
container (the `docker` driver): its `fluxiq-runner serve` launches the same
browser host as the pool, and takes each ticket from `fluxiq-runner enrol`,
which the driver runs with `docker exec` and feeds on its standard input.

## Selection and lifecycle

Every leaf's action and evidence read uses its leased session. A leased run never
falls back to another host. Concrete independent resources can run in one project;
the resource scheduler excludes concurrent owners of the same resource. Runs
without such a current lease retain the project admission gate. The driving
gate for a part run (`project-parts/run/driving-gate.ts`) asks admission with
`ownLeaseAdmits: false`, so it always reads the project's sessions: it is asked
from inside a lease, and the lease shortcut would otherwise hide a plain Flow
run that holds none.

The pool's domain must match the instance's explicit domain. A FluxNode must
explicitly name that runtime; an absent or different runtime is refused before a
host is acquired. A pipeline leases only for each mapped FluxNode, so one host
can serve a pipeline whose children wait for it.

A run a person holds keeps its host for the pool's `heldAllowanceMs` (15 minutes by
default), because other runs wait for it. The pool ends no run: once a hold has lasted
the allowance, the run control gives the attempt's place back
(`answer-first/attempt-in-flight/place.ts`), the attempt stops where it stands and keeps
its row, act record and recording, as a closing Core's does, and the FluxNode ends
`waiting_for_person` with its resume handle. The lease is released as for any run that
has ended. A resume leases a host again and carries the attempt on from how things stand
there. A server with no pool does the same under its own `heldRunAllowanceMs`, which the
program runtime sets on every profile but `local`.

A run that waits for a person's answer is held for the same allowance, whatever
`deadlines.personWaitMs` its program set: `hosts/unanswered-wait.ts` adds up the time
its questions went unanswered, a person's answer starts it again, and when the allowance
is spent the question gives the attempt's place back by the same call a hold does. A
`local` host has no allowance, so there the program's own time stands.

Startup waits for each launched host and its gateway enrolment. A partial startup
closes the hosts already started. A fresh host that closes unexpectedly is
replaced with fresh state and a new ticket. Named state is retained and a closed
named host is reported rather than automatically replaced. Stop cancels a queued
acquisition without claiming a host. Shutdown aborts owned leaves, revokes their
machine authority immediately and drains their execution-owner cleanup alongside
host closure before closing the listeners and instance. The built-in FluxNode
service implements the optional in-process `FluxNodeService.close()` port: it
refuses new admissions and drains accepted registrations, controllers and leaf
finalization before the host pool is closed. Controllers use this lifecycle;
they never acquire a host merely to be included in shutdown. The SDK
wrapper's IPC channel lets its engine observe wrapper death on Windows as well
as POSIX. A launcher owns its own hard-parent-death cleanup implementation.

## Binding a model provider

Hosts bind execution providers through
`automationStudio.bindLlmExecutionProvider`. `fluxiq/automation` exports Core's
`createAutomationStudioAnthropicProvider` and its options type so a host can
supply its credential resolver and transport without copying prompt construction,
provider transport or answer decoding. A provider's construction makes no call.
Every actual call still passes through Core's model execution and accounting.

The provider-free downstream host proof supplies an isolated loopback scripted
transport through this seam and loads no real provider key. Its report counts
scripted requests and engine model decisions separately from paid calls. This
does not implement production headless key custody: mapping an API-key caller to
the appropriate production credential holder remains the P3b integration seam.
