# Platform: The IAM Engine

`packages/fluxiq/src/platform/` holds the hosted platform's own machinery, as
distinct from the programs, flows and runtime that run inside a workspace.
Today it holds three things: the IAM engine under `platform/iam/`, the
platform store under `platform/store/` and the account provisioning service under
`platform/provisioning/` (lane B1). The IAM engine
answers one question, "may this principal perform this action on these
resources?", using policy documents in the shape AWS IAM administrators
already know.

## Status

The engine is complete, tested and enforced (lane B3, t803). Provisioning
(lane B1) authorises each operation through it (see Provisioning), every
program endpoint is decided by it in `GlobalProgramApiRegistry.call`, and every
authenticated app route asks the registry's `authorize` (see
[Enforcement](#enforcement)). On `local` and `self-hosted` each decision equals
the role check it replaced, by construction and by the parity tests (see
[Parity](#parity)); only `service` narrows a `FluxIQUserAccess` user to their
own resources.

`createGlobalProgramRuntime` builds the registry from the resolved deployment
profile (`resolveFluxIQProfile(process.env)`, so `FLUXIQ_PROFILE` unset is
`local`) and the `iam` option it is given (`FluxIQOptions.iam`): a local or
self-hosted install decides exactly as before, and `service` decides by the
policies `iam.source` attaches. On every profile each decision is recorded in
`iam.audit` when one is given, and the web server gives one on every profile:
its route decisions are persisted for every allowed state change and every
refusal, while allowed reads are not persisted (see [Audit](#audit) and
[Web workspace manager](#web-workspace-manager)). Under
`service` the same runtime also bounds the client gateway's ended sessions to
one hour (`endedSessionMaxAgeMs`). `PlatformServices.workspaceIam(workspaceId)`
returns the per-workspace `IamStore` provisioning attaches member policies to,
which the web workspace manager passes as its lazy `iam.source`. Every
workspace, on every profile and including the primary, shares the root-owned
buffered decision audit.

The plan's terms (principals, FRNs, policy kinds, actions) are in the
[hosted production plan](../working/hosted-production-plan.md), "Permissions
(IAM Model)". The wire contracts are frozen in `@fluxiq/contracts/iam`; this
document describes the implementation behind them.

## Layout

`platform/iam/` has one directory per responsibility. Each has a barrel
`index.ts`, and `platform/iam/index.ts` re-exports all of them. Shared types
sit in `iam/types.ts`.

| Directory | Responsibility | Main exports |
| --- | --- | --- |
| `frn/` | Build the FRNs the engine needs. | `iamWorkspaceFrn`, `iamPrincipalFrn`, `iamProgramFrn` |
| `evaluate/` | Pure, deterministic policy evaluation. | `compileIamPolicySet`, `evaluateIamRequest`, `iamTrustAllows` |
| `predefined/` | The seven FluxIQ-managed policies. | `IAM_PREDEFINED_POLICY_DEFINITIONS`, `resolveIamPredefinedPolicy`, one constant per policy |
| `store/` | Persist policies, attachments, groups, roles, service identities. | `IamStore`, `IamStoreError`, `IamRecordRepository` |
| `audit/` | Compact, day-partitioned decision log, and the filter that keeps changes and refusals. | `IamAuditStore`, `BufferedIamAuditSink`, `MemoryIamAuditSink`, `iamIpPrefix`, `IamDecisionAuditFilter`, `iamReadActionsOf` |
| `authorize/` | Resolve, evaluate, audit: the one entry point. | `IamAuthorizer`, `IamRequestAuthorizer`, `IamPolicySource` |
| `catalog/` | Generate the action catalog from endpoint registrations. | `generateIamActionCatalog`, `IAM_READ_ONLY_ACTIONS`, `IAM_DESTRUCTIVE_ACTIONS` |
| `parity/` | Prove IAM agrees with today's role checks. | `compareIamRoleParity` |

Dependency direction: `authorize` uses `evaluate`, `audit` and a policy
source; `store` fits the policy source structurally; `predefined` and
`parity` use `evaluate` and `catalog`. `evaluate` imports nothing else from the
engine. The one file outside `platform/` the work touched is
`programs/identity-access/runtime/roles.ts` (see [Role mapping](#role-mapping)),
and it imports nothing from `platform/`.

## Evaluation

`evaluateIamRequest` takes a compiled policy set, the principal, one action,
one or more resources and the request context, and returns an `IamDecision`.
`compileIamPolicySet` does the work once per set: every pattern becomes an
anchored regular expression and policy variables are bound.

### Decision order

1. A matching `Deny` in the identity policies, guardrails, session policies or
   permission boundary denies. The decision cites the first one in that order.
2. Otherwise the request is allowed only when all of these hold: an identity
   `Allow` matches; every session policy has a matching `Allow`; the
   boundary, if there is one, has a matching `Allow`. Identity AND every
   session AND boundary, as in AWS.
3. Otherwise it is an implicit deny (default deny).

An `Allow` in a guardrail never grants (the grammar refuses one anyway). A
malformed request is an implicit deny: an action that is not a canonical
`<service>:<Action>` name (so no wildcards, and `studio:createProject` is
refused), or a resource that is not a concrete FRN.

### Matching

- `*` matches any run of characters, including none, and crosses `:` and `/`.
  `?` matches exactly one character. Everything else is literal.
- Actions compare case-insensitively. Resources and trust principals compare
  case-sensitively. String conditions are case-sensitive.
- `NotAction` and `NotResource` invert the match.

### Variables

`${fluxiq:PrincipalId}` binds to the principal's id and `${fluxiq:WorkspaceId}`
to the workspace the set was compiled for. They are bound at compile time in
resource patterns and string condition values, and a bound value is literal:
its characters are never wildcards.

A pattern or value that needs an unbound or unknown variable matches nothing.
So a `NotResource` using one excludes nothing, and a deny fence such as
`Deny NotResource frn:fluxiq:*:${fluxiq:WorkspaceId}:*` denies everything for
a principal that has no workspace. That fails closed.

### Conditions

Operators are ANDed, keys under an operator are ANDed, and a key's listed
values are ORed. Supported operators: `StringEquals`, `StringNotEquals`,
`StringLike`, `Bool`, `IpAddress`, `NotIpAddress`, `DateLessThan`,
`DateGreaterThan`, each with the `IfExists` suffix. IPv4, IPv6 and CIDR work;
`::ffff:a.b.c.d` is compared as IPv4; addresses of different families never
match.

A missing condition key follows AWS: an `...IfExists` operator passes;
otherwise a negated operator (`StringNotEquals`, `NotIpAddress`) passes; every
other operator fails. So `Deny` with `NotIpAddress` denies a request that has
no source IP, and `Allow` with `StringNotEquals` allows one where the key is
absent. A null resource owner or null workspace counts as missing.
`fluxiq:ResourceTag/<key>` reads only the resource's own keys.

A policy that breaks the grammar (an unknown operator, a key and operator of
the wrong type, a statement with both or neither of `Action` and `NotAction`)
makes compilation throw rather than quietly allow or deny. A parsed document
can never contain one.

### The fullAccess fast path

A set is `fullAccess` when all of these hold: it has a workspace; no policy in
it holds any `Deny` (so any guardrail turns it off); some identity statement
is an unconditional `Allow` of `*` on `*` or on
`frn:fluxiq:*:${fluxiq:WorkspaceId}:*`; and every session policy and the
boundary hold such a statement too.

For a resource in the same workspace, or the workspace's own FRN, such a set
allows without matching statements one by one. The fast path never changes a
decision: with no `Deny` anywhere, full evaluation would allow the same
resource. Only the cited statement differs (the full-access grant rather than
an earlier, narrower one). `IamDecision.fullAccess` is true only when every
resource of an allowed request took the path, and the authorizer uses it to
skip per-item list filtering.

### Trust policies

`iamTrustAllows` decides who may assume a role. It binds the caller's id and
the context workspace, needs `Principal.FluxIQ` to match the caller's FRN and
the action to match `iam:AssumeRole`, evaluates conditions with resource keys
missing, lets `Deny` win, and otherwise returns the first matching `Allow`.

## The resource rule

A request names no pattern, only concrete FRNs. Every program registration now
declares the resource it acts on (see [Enforcement](#enforcement)); the table
below is the fallback for a registration that declares none (test doubles
only: a registry test fails the build on any live one), and the rule for a
create or a list across the whole workspace:

| Request | Resource evaluated |
| --- | --- |
| Create or list in a workspace service | `frn:fluxiq:platform::workspace/<ws>` |
| Any other non-operator action | the same workspace FRN |
| Operator program action | `frn:fluxiq:ops:<ws>:program/<programId>` |

The workspace FRN has an empty workspace segment, so the content pattern
`frn:fluxiq:*:${fluxiq:WorkspaceId}:*` does not match it. A policy that
should cover the whole workspace, including top-level creates and lists, must
list the workspace FRN as well (or use `*`). The predefined policies that
grant workspace-wide access do.

## Predefined policies

All are version `v1`, parsed against the grammar when the module loads and
deep-frozen. `resolveIamPredefinedPolicy(name)` looks one up by exact name and
has the shape the store's `resolveManagedPolicy` needs. Policies built "from
the generated lists" use `IAM_READ_ONLY_ACTIONS` and `IAM_DESTRUCTIVE_ACTIONS`.

| Policy | Kind | What it does |
| --- | --- | --- |
| `FluxIQOwnerFullAccess` | identity | `Allow *` on the workspace content and the workspace FRN, no condition, so it takes the fast path. Reaches nothing outside the workspace except `compute:*` on the install's own compute (`OwnerInstallCompute`, `frn:fluxiq:compute::*`), decided in full, never on the fast path. |
| `FluxIQAdministratorAccess` | identity | An unconditional `Allow *` on the workspace content, and `Allow` of the `studio`, `secrets`, `gateway`, `iam`, `ops`, `environments`, `commerce`, `data` and `compute` services on the workspace FRN, and `compute:*` on the install's own compute (`InstallCompute`, `frn:fluxiq:compute::*`): on local and self-hosted, one workspace, its administrator is the install's administrator. No `platform:*` (platform FRNs have no workspace segment, so the content grant cannot reach them). It reaches every endpoint today's admin does, and the content grant makes it full access, so the single local owner, who is `admin` today, keeps the list fast path. |
| `FluxIQReadOnlyAccess` | identity | The actions in the generated `programs.read` list, one statement per service, on the same two resources. This includes explicitly registered self-service writes such as the caller's own preferences and username re-case. |
| `FluxIQUserAccess` | identity | Own data: `studio`, `secrets` and `gateway` actions on resources whose owner is the principal. `Create*` of those services on the workspace FRN, and the workspace-wide lists that filter their items, named one by one (`studio:ListConversations`, `studio:Projects`, `secrets:Snapshot`), never `List*`. The workspace settings a person reads to use it (`IAM_USER_WORKSPACE_SETTING_READS`), on the workspace FRN and only when `fluxiq:RequestOrigin` is `panel`, so a paired browser's credential is refused them by IAM itself: `secrets:GetAssistantModel`, which provider and model the panel assistant uses, the same `modelSettings` the filtered snapshot already carries (key ids, a provider, a model; never a key's name, value or seal); and `studio:GetPanelAssistantAllowance`, what one message to the assistant may spend, so Settings shows it. Self-service password, PIN, TOTP, session and vault actions, the person's own preferences (`iam:GetMyPreferences`, `iam:UpdateMyPreferences`) and their own sign-in name in another case (`iam:RecaseMyUsername`, only its capitals), and `secrets:Unlock`, on the principal's own user FRN. The panel assistant's endpoints for the person's own chats, named one by one (`studio:ListPanelThreads`, `GetPanelThread`, `GetPanelThreadAttachment`, `OpenPanelThread`, `RenamePanelThread`, `DeletePanelThread`, `SendPanelMessage`, `AnswerPanelAsk`), on the principal's own user FRN and only when `fluxiq:RequestOrigin` is `panel`, so never to a paired browser; a project-bound attachment is decided again on its project. Reading the allowance is not among them: its endpoint declares the workspace, where the setting reads grant it. Not `studio:SetPanelAssistantAllowance`, which sets one allowance for the whole workspace, nor `secrets:SetAssistantModel` or `secrets:SetDefaultKey`, which `set-assistant-model` and `set-default-key` decide on the workspace FRN: a member cannot make even their own key the workspace's default or the assistant's. A person sends on the workspace's assistant key with no key action at all (Model keys, "The workspace's assistant key"); `OwnData` never reaches another person's key, so it is never revealed, listed, changed, chosen or offered by them. `secrets:OfferKey` (`offer-key`) on their own key is theirs under `OwnData`. Saving, replacing and removing the key their own chats use (`IAM_OWN_MODEL_KEY_ACTIONS`: `secrets:SaveModelKey`, `ReplaceModelKey`, `RemoveModelKey`) on the principal's own user FRN, from any origin (`OwnModelKey`, t950): each endpoint declares the caller's own user and nothing else, so a member reaches only their own key and never the workspace's assistant key. No `CreateUser`, `UpdateUser` or `iam:Snapshot`. `data:Read` and `data:Export` only inside the same owner-conditioned `OwnData` statement, on `data` resources the person owns, never `data:ManageConnections`. `environments:View` and `environments:TakeControl` on the workspace FRN and the workspace's `environment/*` resources (`OwnCloudBrowsers`); no `commerce` action. |
| `BillingAdmin` | identity | The workspace's money and nothing else: `commerce:ManageBilling`, `commerce:ViewInvoices`, `commerce:SetSpendingLimit`, `iam:GetBillingStatus` and `iam:StartCheckout` on the workspace content and the workspace FRN. It reaches no `studio`, `secrets`, `gateway`, `environments` or `data` action. Provisionable like the other user-level policies; attach it beside `FluxIQUserAccess` for a person who also works in the workspace. |
| `FluxIQBrowserSession` | session | Allows `gateway` and `studio` in the workspace; of `secrets`, only the session's own person's model key (`IAM_OWN_MODEL_KEY_ACTIONS` on their own user FRN), `secrets:Snapshot` (how the browser shows Ready, and what the model-access push is decided by) and `secrets:UseKey` (the person's own model calls; which keys is the identity policies' decision). Denies all `iam` actions, `secrets:RevealKey` and the generated destructive actions. Under `service` it is the session policy of every paired client (`ProgramIamGate`, t950), in place of the legacy permission session, so a member's browser is decided by the member's policies; under `local` and `self-hosted` a paired client is still narrowed by its role's permissions. A connected browser acts as its user, narrowed by this. |
| `FluxIQProvisioner` | identity | For the website's provisioning identity: allows `platform:*Account*` on account FRNs; denies everything on any FRN with a workspace segment and on workspace FRNs. |
| `FluxIQServiceGuardrail` | guardrail | `Deny ops:*`, `Deny platform:*`, (v3) `DenyInstallCompute` (`compute:*` on `frn:fluxiq:compute::*`: FluxIQ Cloud's pools and hosts are the operator's server file's, never a tenant administrator's) and (v2) `DenyLocalIdentityAdministration`: `iam:CreateUser`, `iam:UpdateUser`, `iam:SetPassword`, `iam:SetPin`, `iam:CreateSession` and `iam:UnlockVault`. Keeps operator actions (including database migration and node registration) out of a hosted workspace, and the tenant's own Identity Access store unadministered: anyone made there could never sign in, so hosted accounts come only from provisioning. A person's own sign-in security is not denied (see [Web workspace manager](#web-workspace-manager)). |

## Store

`IamStore` persists everything the evaluator needs and builds the policy set
for a principal. It is a facade over small collaborators sharing one scope
(workspace id, record access, clock, audit). Records go through
`IamRecordRepository`, a structural interface (list, get, put, delete over
envelopes) that the database manager's repositories satisfy. Only `JsonObject`
is imported from outside the directory.

| Record | Id | Holds |
| --- | --- | --- |
| `iam.policy` | `policy/<name>` | A customer policy: kind, versions, default version |
| `iam.group` | `group/<name>` | Members |
| `iam.role` | `role/<name>` | Trust policy |
| `iam.service-identity` | `service-identity/<name>` | The identity's own data |
| `iam.attachments` | `attachments/<principal FRN>` | Managed policy names attached to any principal type |
| `iam.inline` | `inline/<principal FRN>/<name>` | An inline policy |
| `iam.boundary` | `boundary/<principal FRN>` | A permission boundary name |
| `iam.guardrails` | `guardrails` | Guardrail names for the workspace |

The envelope's scope is the workspace id (null at platform level).

**Kinds are told apart by id, workspaces by the repository's scope.** The
first column is the envelope kind the store writes, but it never reads it back:
`SQLiteRepository` stores its own repository kind (`platform.iam`) over every
row's. `get` finds a record by its id, and `list(kind)` keeps the ids that are
`<kind>` or start with `<kind>/`. A workspace's rows are the ones the repository
returns for its scope (a database per workspace for SQLite); the scope a row
comes back with is not compared, because SQLite lower-cases it.
`store/tests/sqlite-iam-store.test.ts` writes every record kind over a real
SQLite repository and reads it back through a second one, with a workspace id
that has capitals.

Validation: names and path segments are checked; documents are parsed against
the grammar for their kind; predefined names are reserved and cannot be
created or deleted; a policy's kind must match its use (attached means
identity, boundary means boundary, guardrail means guardrail), checked on
write and again when resolving. Limits: 5 versions per customer policy, 20
guardrails, and a cap of 20 attached policies per principal. A policy that is
still attached cannot be deleted. Deleting a group, role or service identity
removes its attachments, inline policies and boundary. Failures are
`IamStoreError` with a closed code union.

`resolvePolicySet(principal, { assumedRole?, sessionPolicies? })` returns the
`IamPolicySet`: the principal's, its groups' and an assumed role's managed
policies (de-duplicated), inline policies named `inline:<type>/<id>/<name>`,
workspace guardrails, session policies, and the boundary. For an assumed role
the boundary is the role's own (none if the role has none; the user's is not
used). An unresolvable policy name throws, which the authorizer turns into a
deny.

Every mutation takes an `IamChangeContext` (actor FRN, origin, request id,
optional IP prefix and deciding statement) and emits one `iam-change` audit
row after a successful write. The store does not authorize; unless the caller
passes the deciding statement it cites `store`. Writes are read-modify-write
with no locking, so the caller must keep to one writer per workspace.

## Audit

`IamAuditStore` is a SQLite file (WAL mode) built to keep one row per decision
affordable.

| Table | Rows | Notes |
| --- | --- | --- |
| `dict` | Every distinct principal, action, resource list, matched statement, origin, IP prefix and non-decimal request id | Loaded into memory at open; never collected |
| `allow_YYYYMMDD` | One table per UTC day, allow decisions | All integer columns, created lazily, no secondary index |
| `long` | Denies and IAM changes | Category column (deny or iam-change), index on time; `hid`, the hidden-item count of a list's refusal row, null otherwise |

Rows are compact because strings are interned: an allow row measured about 30
bytes (29.9 over 10,000 polling-like rows). A request id that is a canonical
decimal number (no leading zero, at most 15 digits) is stored as that integer;
any other id, such as a UUID, is interned and stored as a negative dictionary
id. This is lossless but costs a dictionary row per request, far above 30
bytes, so callers that want the compact path issue decimal ids.

`BufferedIamAuditSink` sits in front of the store. `record()` never awaits or
throws. Allows flush at 100 rows or after 1 second; a deny or IAM change
flushes immediately along with any buffered allows. A crash can therefore lose
up to 1 second (and up to 100 rows) of allows, never a deny. A failed flush
requeues its rows and reports through `onError`; past 10,000 retained rows the
oldest are dropped and counted. Shutdown must call the sink's `close()` and
then the store's `close()`.

Reads (`principal`, time range, categories, limit) scan only the day tables
overlapping the range and return newest first. `expire` drops whole allow-day
tables older than the allow retention and deletes aged rows from `long`
according to its own retention. `iamIpPrefix` records a network prefix, not
the full address. `MemoryIamAuditSink` is the in-process sink for tests.

**What is persisted.** `IamDecisionAuditFilter(target, isRead)` sits in front
of a sink and keeps every `deny` (a refused read included), every
`iam-change`, and every `allow` of an action that changes state; it drops the
`allow` of a read. It passes kept records through unchanged, and never awaits
or throws: if `isRead` throws, the row is kept. `iamReadActionsOf(endpoints)`
names the reads among a registry's endpoints: the actions whose catalog level
(`iamEndpointAccessLevel`) is `Read` or `List`, counted as a read only when
every program that registers the action registers it as one; an unknown
classification is kept. The web server builds its `iam.audit` from these on
every profile (see [Web workspace manager](#web-workspace-manager)).

**A list is one row.** A list request that hides items from its caller
(`IamRequestAuthorizer.filter`, behind every registry list through
`filterProgramList`) still decides each item on its own, but writes one row for
the request, never one per item: a `deny` naming the list's action and scope,
citing the statement that denied the first hidden item, with `hidden`, how many
items it hid. A list that hides nothing writes one `allow` row, which the
filter above drops for a read, so it persists nothing. The full-access fast path
and an empty list still write the scope's own row. The count is stored in
`long.hid`; a file made before that column existed gains it at open (`ALTER
TABLE ... ADD COLUMN`) and its rows read back without `hidden`. The Activity
route copies `hidden` into an entry only as a positive whole number, from its
field allow-list, and the Activity screen shows it as "N items hidden". The row
does not say which items were hidden; the policies and owners at that time do.

## Authorizer

`IamAuthorizer(source, sink)` is the entry point B3 will call. `source` is an
`IamPolicySource` (`resolvePolicySet` and `getRole`); `IamStore` fits.

- `authorize(principal, action, resources, context, options?)` returns an
  `IamDecision`.
- `forRequest(principal, context, options?)` resolves and compiles once and
  returns an `IamRequestAuthorizer`, so many decisions in one request pay
  once. It has `decide(action, resources)` and
  `filter(action, items, toResource, listScope)`.
- `assumeRole(caller, roleName, context, sessionPolicy?)` checks the trust
  policy, then the caller's identity policy, and returns the role principal
  with the options to use for later decisions.

It fails closed. If the store throws, a policy will not compile or the
evaluator throws, the decision is an implicit deny with its own audit row;
`authorize` does not throw for those. A throwing audit sink does propagate, as
an error and never as an allow.

Each `decide` writes exactly one audit row (category from the decision, time,
request id, principal FRN, action, resources, matched statement, origin, IP
prefix). A request id comes from the context or is generated once per request.

`filter` decides on the list's scope first. If that is allowed by the fast
path and every item is covered by it, one row is written and all items are
returned. Otherwise each item is decided on its own and only allowed items are
returned, but the request writes one row, never one per item: a `deny` with
`hidden: k` when k items were hidden, else one `allow` (which the audit filter
drops, since a list is a read). An empty list writes the single scope row.

`assumeRole` writes one deny row (action `iam:AssumeRole`, the role FRN) for an
unknown role, a missing workspace or a trust refusal. When trust allows, the
identity check records its own row. The result is a role principal
(`type: "role"`) plus `assumedRole` and session-policy options. The contract
defines no separate role-session FRN yet, so the role FRN stands in for it.

## Enforcement

Lane B3 (t803) puts the engine in front of every program endpoint and app
route.

**Declarations.** Each `registry.register` carries, beside `permission` and
`classification`:

- `action`: exactly `iamActionName(<service>, <endpoint>)`, and `accessLevel`:
  exactly `iamEndpointAccessLevel`; `register` throws on any other, so the
  catalog cannot drift from the registrations;
- `resource`: `{ types, of(request) }`, built with `endpointResource` in
  `programs/_shared/iam/` (`workspace()`, `program()`, `project()`,
  `projectChild(kind, field)`, `key()`, `schedule()`, `client()`, `user()`,
  `selfUser()`, `custom()`). It names what the handler actually scopes by: a
  create or list inside a project acts on the project, a top-level create or
  a list across the workspace on the workspace, an operator endpoint on its
  program;
- `list` (optional): for a list across the workspace, the items, each item's
  resource and how to rebuild the payload; the registry keeps only the items
  the caller may read;
- `creates` (optional): the resource a successful call created; the registry
  records the caller as its owner.

**Resources.** `describeProgramResource` turns a ref into an FRN. An id that is
not an FRN segment is encoded; a missing one is the placeholder `~` with no
owner, so a malformed request can never widen access. A project's child
(`project/<id>/flow/<id>`) is owned by its project's owner, a user FRN by that
user. Programs register owner resolvers by kind (`registerResourceOwners`):
Automation Studio for projects, Secret Keys for keys (the key's `createdBy`).
A connected client (`client`, the `gateway` FRN type `browser`) has no
resolver yet. Owners are looked up only under `service`.

**Who is asked** (`ProgramIamGate`).

| Profile | Identity | Session | Guardrail |
| --- | --- | --- | --- |
| `local`, `self-hosted` | the role's predefined policies plus `FluxIQPermissions`, allowing exactly the actions whose permission the actor holds | `FluxIQPermissionSession`, the same set | none |
| `service` | what the IAM store attaches to `user/<id>` | `FluxIQBrowserSession` for a paired client only (t950; before, the permission session of its legacy role) | `FluxIQServiceGuardrail` |

On `local` and `self-hosted` identity can never allow less than the actor's
permissions and the session never more, so every decision equals
`permissions.includes(permission)`, including a paired client's narrowed
permissions and an edited role. An actor holding every permission gets
`Allow *`, so the single owner keeps the full-access fast path. These sets are
compiled once and cached (256 entries; `register` clears the cache). On
`service` with no store, everything is denied. A refusal keeps today's
`authorization.forbidden` shape and, on `local`, today's wording; the PIN check
for `destructive` endpoints is unchanged.

**App routes.** `apps/web/src/lib/app-route-iam/` holds one table,
`APP_ROUTE_IAM_CONTRACTS`: each authenticated route and method has an action
(framework setup, migrate and io are `ops` actions on the program FRN
`framework`, which the guardrail denies on `service`), today's permission, and
its resources from the route parameters. `authorizeAppRoute` calls
`GlobalProgramApiRegistry.authorize`. `/api/programs/[programId]/[endpoint]`
only marks the actor's channel (`panel` or `paired-client`), because `call`
decides it. Login and logout stay unauthenticated. Route actions are not in
the generated catalog yet (see Known gaps).

**Project ownership.** `AutomationStudioProject.ownerUserId` is the owner
recorded in `<automation data dir>/ownership/projects.json` (a SQLite row
under layout v2, one transaction per change), beside the projects and outside
the runtime's own records (`framework/persistence/automation/ownership/`). A
creator is recorded through `create-project`'s `creates`. The migration gives
an unowned project the workspace owner, or the first enabled `admin` by
creation; it is idempotent, never overwrites, and runs lazily on first lookup,
so no project is ever ownerless while an administrator exists. An id that is
not a project answers no owner.

Trusted in-process host initialization can record a project's creator with
`recordAutomationStudioCreatedProjectOwner(service, projectId, userId)` from
`fluxiq/automation`, reusing that service's registered owner resolver.
It refuses missing registration, nonexistent projects, empty owners and a
different recorded creator. Repeating the same creator is safe, including a
retry after creating the project but failing to assign its owner; a migration
default can be replaced by the creator. This seam creates no session and
does not authorize a user request. Ordinary callers use the IAM-gated
`create-project` endpoint; host modules remain trusted server code.

## Catalog generator

`generateIamActionCatalog` turns endpoint registrations (program id, endpoint,
permission, classification) into the action catalog:

- The service comes from the program id: `automation-studio` is `studio`,
  `secret-keys` is `secrets`, `identity-access` is `iam`, `client-gateway` is
  `gateway`, and the seven operator programs are `ops`. The action is the
  endpoint in PascalCase (`create-project` is `studio:CreateProject`).
- The access level is an override if one exists (`iam:CreateUser` and
  `iam:UpdateUser` are `PermissionsManagement`), else `List` for `list-*`
  endpoints, else derived from the classification. An unknown program or an
  undecidable level throws.
- Registrations that map to the same action merge into one entry whose
  `sources` lists every registration, ordered by program id then endpoint.
  Merged ones must agree on access level and destructiveness or generation
  throws; more than 16 sources throws `IamCatalogSourceLimitError`.
- Resource types are `["program"]` for `ops` and `["*"]` for everything else,
  a placeholder until B3 declares real ones.
- Declared actions (`IAM_DECLARED_ACTIONS`) are a third input: actions the
  catalog names before any route or endpoint serves them, with a `declared`
  source: `environments:View`, `environments:TakeControl`,
  `commerce:ManageBilling`, `commerce:ViewInvoices`, `commerce:SetSpendingLimit`,
  `data:Read`, `data:Export`, `data:ManageConnections`, `compute:View`,
  `compute:ManageHosts`, `compute:ManageCloudAccounts` and `compute:UsePool`. A declaration may
  name a `permission` (`environments:View` and `data:Read` need `programs.read`,
  so `FluxIQReadOnlyAccess` lists them). When an app route later registers the
  same action it merges its `route` source into the entry if the access level
  and destructive flag agree, and generation throws if they do not; every other
  duplicate still throws. The services `environments` (`environment`),
  `commerce` (`plan`) and `data` (`connection`, `dataset`, `run`, `export`) have FRNs of the form
  `frn:fluxiq:environments:<ws>:environment/<id>`. `compute` (`install`, `pool`, `host`,
  `cloud-account`) has an optional workspace segment: `frn:fluxiq:compute::pool/<id>` is an install pool
  (the operator's server file or an install administrator), `frn:fluxiq:compute:<ws>:pool/<id>` a
  workspace's bring-your-own pool, and `frn:fluxiq:compute::install/this` the install itself, which an
  action on no specific host or pool evaluates against (`iamComputeFrn` builds each). `compute:ManageHosts`
  and `compute:ManageCloudAccounts` are `PermissionsManagement` and destructive: install hosts reach as far
  as the host keyring's custody, and a cloud account spends its money. `compute:UsePool` is the grant a
  bring-your-own pool's owner gives before an environment is placed there. Workspace administrators hold every
  compute action on their own pools (`AdministratorContent`); no other predefined policy grants compute.
  The legacy `compute.control` permission is gone with the Compute Control program.

On the live registry, 236 registrations produce 230 actions. `ops:Snapshot` is
shared by the 7 operator programs (its `sources` lists all seven). 194 actions have only the default resource type. By service: 176 `studio`,
12 `iam`, 6 `secrets`, 36 `ops`, none for `gateway`, which has no
registrations.

Two checked-in lists are generated from the same data:
`IAM_READ_ONLY_ACTIONS` (98 actions whose registration needs `programs.read`)
and `IAM_DESTRUCTIVE_ACTIONS` (16: 3 `ops`, 13 `studio`; destructive or
destructive-ungated). The catalog's own `destructive` flag also counts
program-gated endpoints, so it is not the same set. Both lists feed the
predefined policies. A test compares the live registry with the checked-in
files and fails on drift. To regenerate, from `packages/fluxiq`:

```text
FLUXIQ_REGENERATE_IAM_CATALOG=1 pnpm exec vitest run src/platform/iam/catalog
```

The full catalog is written as `packages/contracts/src/iam/actions.generated.ts`
by the same regeneration command, and the same test fails when it drifts.

## Parity

`compareIamRoleParity` runs every registration against each role twice: with
today's `permissions.includes(permission)` and with the IAM engine using the
role's policies as identity policies, under both the `local` and `self-hosted`
profiles with origin `panel`. A live test runs it over the real registry.

Since B3 a second live test (`programs/_shared/tests/api-iam-parity.test.ts`)
compares at the call level: every registration through
`GlobalProgramApiRegistry.call`, for admin, viewer, a paired admin and viewer,
an edited role, an unmapped role and a `user` role, under `local` and
`self-hosted`, with and without ids in the payload, against
`permissions.includes`. The app routes have the same check in
`apps/web/src/app/api/tests/app-route-iam-parity.test.ts`. An escalation test
(`api-iam-escalation.test.ts`) runs `service` with two `FluxIQUserAccess`
users: neither reaches the other's project or its children, any operator
endpoint, `iam:Snapshot`, `CreateUser` or `UpdateUser`, or any unfiltered
action on the workspace other than a create and the named setting reads
(`IAM_USER_WORKSPACE_SETTING_READS`, each a registered read the user is
allowed), and each list shows only the caller's own items.

Result: for all 236 registrations, admin and viewer have 0 mismatches
(472 pairs, 944 decisions; 340 pairs allowed and 132 refused today). The
viewer's 104 allowed registrations are the 98 read-only actions plus the six
extra registrations sharing `ops:Snapshot`. The owner policy matches admin and
takes the fast path on all 472 decisions.

The role-level check does not cover the app routes or `service`; the
call-level, route and escalation tests above do.

## Role mapping

`programs/identity-access/runtime/roles.ts` gains `ROLE_POLICY_NAMES` and
`rolePolicyNames(roleId)`: `admin` maps to `FluxIQAdministratorAccess`,
`viewer` to `FluxIQReadOnlyAccess`, `user` to `FluxIQUserAccess`. The existing
roles are unchanged and no `user` role was added to the defaults. The lookup is
own-property only, so `constructor` returns null.

## Platform store

`platform/store/` persists the platform's own records: accounts, workspaces,
memberships, one-time link tokens and idempotency answers. The `PlatformStore`
type in `store/types.ts` is the port. Nothing in it caches, so a second process
over the same repository sees a write on its next read. No record ever holds a
password, a hash of one, a key, a session id or a raw link token. Writes are
last-writer-wins per record.

**Connections.** `PlatformRecords.put` and `IamRecords.put` are one repository
operation (the repository's `put` keeps a row's creation time itself), so a write
opens its database once. The web server composes one `SQLiteConnectionPool` per
platform composition and passes it to both SQLite repositories, which share
`global.sqlite`; each provisioning operation (and so each deletion-sweep pass)
runs inside `pool.keepWhile`, so a request opens each database file once (the
platform file and the new workspace's IAM file for `createAccount`) instead of
once per read or write, and every handle closes when the operation ends.
`closePlatformServices` closes any that remain.

| Record | Id | Holds |
| --- | --- | --- |
| Account | `account/<userId>` | Email (trimmed, lower-cased, unique), display name, external id, identities, status (`active`, `disabled`, `deleted`), origin, sign-in times, a scheduled deletion |
| Workspace | `workspace/<id>` | Kind (`personal`, `organisation`, `single`), the owning account of a personal one |
| Membership | `membership/...` | Workspace, user, predefined policy names, groups, `active` or `removed` |
| Link token | `link-token/<digest>` | Purpose, account, `continueUrl`, created, expiry, used time |
| Idempotency | `idempotency/<operation>/<requestId>` | Input digest and the first response |
| Index rows | `email/<encoded email>`, `external/<encoded id>` | `{userId}`, so finding an account by email or external id is a get, not a scan |

There are two implementations of the port, and `createPlatformStore({
repository? })` picks one. With no repository it returns `MemoryPlatformStore`
(maps, cloned on the way in and out; for tests and a throwaway instance). With
one it returns `RepositoryPlatformStore` over the structural
`PlatformRecordRepository` (list, get, put and delete over envelopes, which the
database manager's repositories satisfy). The repository store writes envelope
kind `platform.<kind>` with scope `domainId: null`. `putAccount` writes the new
index rows, then the account, then removes the old index rows. A stale index row
(its account is gone or the value changed) is ignored on read, and a taken email
or external id throws `PlatformStoreConflictError`. A link token is usable when
its purpose matches, it is unused and `expiresAtMs` is in the future.
`consumeLinkToken` is serialized per process; across processes it is
last-writer-wins. `releaseLinkToken(digest, usedAtMs)` puts a token consumed at
that time back unused (false when it is gone or was used at another time), for a
redemption that failed after consuming it.

**Kinds are told apart by id prefix, not by envelope kind.** `SQLiteRepository`
writes its own repository kind over the envelope's kind, so on a real SQLite file
every row reads back with the same kind, and a filter on `platform.<kind>` finds
nothing. The platform store therefore reads by the `<kind>/` id prefix and still
writes the envelope kind for repositories that keep it.

The IAM store (`IamRecords`) does the same: it reads by the `<kind>/` id prefix
(see [Store](#store)), so `createPlatformServices` passes its IAM repository
through unwrapped. The adapter that once carried the IAM envelope kinds inside
each row's data is gone.

## Provisioning

`platform/provisioning/` is the service behind account creation. The contract
(operations, inputs, results, error codes and their HTTP statuses) is frozen in
`@fluxiq/contracts/platform`. `provisioning/types.ts` is the code-side seam:
`PlatformProvisioning.run(operation, input, caller)`, `PlatformAccountLinks` for
the welcome and reset pages, `PlatformIdentityPort` (structurally a subset of the
identity-access service) and `EmailSender`. `createPlatformServices(options)`
composes everything and returns `{ store, provisioning, links,
provisionerCaller(sourceIp?) }`. It takes the platform repository, a separate IAM
repository, the identity service, the public origin, the tenancy, an email sender
and an audit sink. The sink is required, so no default silently drops rows.

### Callers, authorisation and audit

Every call is exactly one IAM decision on a platform account FRN
(`frn:fluxiq:platform::account/<id>`), recorded with origin `provisioning`.

| Caller | Who | How it is decided |
| --- | --- | --- |
| `service-identity` | The website backend over the private listener | The IAM authorizer, against the identity's attached policies (`FluxIQProvisioner`). The identity is named `website-backend` unless configured; creating it and attaching the policy is idempotent. |
| `platform-admin` | The operator's command line | Allowed; recorded as `{policy: "platform-admin", sid: null}` |
| `in-process` | Server code that already authorised its person (the owner claim, the admin "add user", a plugin) | Allowed; recorded as `{policy: "in-process", sid: null}`, with the acting user as principal when there is one |

The evaluator denies any resource that is not a concrete FRN, so a decision
cannot be made on `account/*`. `createAccount` is decided on the id it will mint,
which becomes the user id, and a lookup by email or external id that finds nothing
is decided on `account/unresolved`.

### Transports

Over `http` a password is refused as an unknown field, `setPassword` is
`operation_unavailable`, an existing email answers `{status: "exists"}` instead of
`email_taken`, and a `userId` comes back only for `created`. An email a person without an
account already signs in with, in any case, is an email in use the same way: identity
access refuses the user (`IdentityUsernameTakenError`, code `identity.username_taken`)
before writing it, and `createAccount` answers `email_taken` in-process or `exists` with
the account-exists mail over HTTP, with nothing written. In-process callers
may pass a password once and see `email_taken`. An input issue names the field
with a fixed message and never echoes a value.

### A call, in order

Parse (with the transport's schema), authorise, take the per-process queue, check
idempotency, execute. `getAccount` takes no request id, so it skips the queue and
idempotency. Only successes are stored for replay. The same `requestId` with the
same input digest (SHA-256 of the canonical input with the password removed)
replays the stored answer; with a different input it is `request_conflict`.
Because the digest leaves out the password, a `weak_password` retried with a
stronger one runs again. A refusal is a typed error. Identity access refusing to
disable, delete or demote the last enabled administrator throws
`IdentityLastAdministratorError` (code `identity.last_administrator`), which
`run` answers as `last_administrator` (409); the port matches the error's code,
never its message. Every operation decides what identity access or the policy
check could refuse before its first side effect, so a refused call leaves
sessions, connected clients, memberships, attachments and rows as they were. Any
other failure propagates as a throw, which the listener answers as
`internal_error` (500) with a generic message.

### Operations

| Operation | Behaviour |
| --- | --- |
| `createAccount` | Runs its checks first and changes nothing until they pass: policies, password (at least 12 characters), workspace, then email. Then creates the identity user (username is the email), the account, the workspace and the membership with its policies. `workspace: "new"` makes a personal workspace and calls `onWorkspaceCreated`. An external id that already names another account is `invalid_input` at `externalId`. With `sendWelcome` it mails the welcome link. |
| `sendWelcome` | By `userId` or `email`. Always answers `accepted`. An unverified active account gets a new welcome link (superseding the old one); a verified one gets the "account-exists" mail; unknown, disabled and deleted accounts get nothing. |
| `setPassword` | In-process only (the offline command line, the platform-admin, or the provisioner's service identity in-process). The operation is authorised and audited first, so it sets the password through `PlatformIdentityPort.resetPassword` with no recheck of the old credential, and it works after a restart. It then revokes the account's other sessions. An account with two-factor sign-in whose credential is sealed is `two_factor` (409), with nothing changed (see "Two-factor and PIN on a reset"). |
| `setPolicies` | Replaces a member's attached policies. The identity role is set first, from the new policies, so demoting the last enabled administrator is `last_administrator` before any attachment or membership changes. |
| `addMember` | Adds an account to an organisation workspace; `already_member` leaves its policies as they were. Needs the `organisation` entitlement, else `entitlement_required`. The identity role is set first, from every active membership plus the new one, so a demotion of the last enabled administrator is `last_administrator` before the membership is written. |
| `suspendMember`, `resumeMember` | One membership in one shared (organisation or single) workspace; the account, its sign-in and its other memberships are untouched. Suspending needs an active membership (`not_found` otherwise, and for a personal workspace), refuses the workspace's last active administrator (`last_administrator`, decided from that workspace's memberships), and sets the identity role without this workspace first; then the membership becomes `suspended` keeping its policies, they are detached, the person's connected clients bound to that workspace are revoked (`revoked_by_admin`), and their session unlocks in its key custody are dropped. Platform sessions stay: the session's workspace is chosen on every request from active memberships, so the next request lands in another workspace or answers 401. Resuming needs a suspended membership and an account that is not disabled (`disabled`), sets the role first, then reattaches the kept policies. Revoked clients stay revoked. |
| `removeMember` | Ends an active or suspended membership of a shared workspace (`removed`, no policies), with the same checks, revocations and custody drop as suspending. A personal workspace is `not_found`: its owner leaves by deleting the account. |
| `disableAccount`, `enableAccount` | Disabling refuses sign-in and revokes sessions and connected clients (`account_disabled`). Enabling restores sign-in; revoked clients stay revoked. |
| `deleteAccount` | `immediate`: runs the deletion cascade below now. `scheduled`: identity disabled first (so a refusal changes nothing), then status `deleted`, sessions and clients revoked; asking again returns the same receipt. |
| `rotateCredentials` | By scope: `sessions`, `browsers`, `password` (sends a reset link) or `all`. Reports the counts and `resetSent`. |
| `getAccount` | By exactly one of `userId`, `email`, `externalId`. Never a hash, a key or a policy's contents. |

**The deletion cascade.** `completeAccountDeletion` is the one hook: `immediate`
calls it, and so does `runDueDeletions`. Each step can be repeated and is keyed by
the deletion receipt id:

1. identity access deletes the user (the only refusable step, `last_administrator`,
   so it comes first and a refusal changes nothing); a deletion not yet recorded is
   then recorded, due at once, so a failure after this point leaves it for the sweep;
2. sessions are revoked, then connected clients in every workspace (`account_deleted`);
3. for each membership, its policies are detached and the person's session unlocks
   in that workspace's key custody are dropped (`dropWorkspaceCustody`);
4. billing is closed (`closeBilling`): the commerce service cancels every
   subscription of the payer that has not ended, with an idempotency key derived
   from the receipt id, records the ended state (ledger rows, which hold the account
   id and no email, stay for the retention period), and closes the provider
   customer. Nothing is billed during the purge that follows. A server that bills
   nothing makes this a no-op;
5. environments are purged (`purgeEnvironments`, the account's and its personal
   workspaces'); until the environment controller is composed into the web server
   this port is a no-op;
6. each personal workspace is deleted: `deleteWorkspaceData` (the workspace manager
   closes it, revokes its custody and removes its root), then its row;
7. the account row, with its memberships and link tokens.

A step that must wait throws `DeletionPending`: a personal workspace with work in
flight (`workspaces.busy`), or a payment provider that did not answer
(`PaymentProviderUnavailableError`). `immediate` then answers `scheduled` with the
receipt, due at once; a run already going keeps going to its result or its budget
and its owner can still stop it. Any other failure surfaces, and the deletion stays
recorded for the sweep.

**Scheduled deletion** waits 7 days. `runDueDeletions(nowMs?)` completes the
accounts that are due; one that must wait stays scheduled, and failures are
collected into one `AggregateError`, so a failed account stays scheduled for the
next sweep. The web server's platform composition runs it every five minutes on
an unreferenced timer (`server/provisioning-listener/cascade/deletion-sweep.ts`),
on every profile, logging each failure's class and count only, and stops it before
the stores close.

**`forbidden_policy`.** Only predefined policies are provisionable. Whether a
policy "grants `platform:*`" is decided by the evaluator, not by reading
patterns: a policy is refused if, attached to a member of a test workspace, it
would allow any provisioning action (or workspace create or delete) on an account
FRN or on another workspace's FRN. Among the predefined policies only
`FluxIQProvisioner` matches. By the contract, `FluxIQOwnerFullAccess` is for
single tenancy only.

**Anti-enumeration.** Over HTTP an existing email answers `exists` with no id, and
Core mails the address "you already have an account". `sendWelcome` always says
`accepted` and `requestReset` always says `ok`. An email that cannot be sent is
reported, never raised, so the answer cannot reveal whether an address has an
account; `resetSent` is false when a send failed. The default report is one
`console.warn` naming the template and the error's class.

**Tenancy.** `single`: one workspace id is given at composition, and its row
(`kind: "single"`) is written the first time it is used.

**The single-tenancy workspace id is `workspace-main`** (the lead's decision,
2026-10-28; no document defined one before). `FLUXIQ_WORKSPACE_ID` overrides it,
in the web app's `getPlatformServices()` and in the offline command line alike.
Lane C, which owns workspaces, may revisit it; changing it after an instance has
data would orphan that workspace's rows, so a change needs a migration. `multi`: an existing
workspace id must name an organisation workspace (a personal one is `not_found`)
and needs the `organisation` entitlement.

**Role mapping until B3.** Identity-access still enforces roles, so each account's
`roleId` is derived from its policies: `FluxIQOwnerFullAccess` or
`FluxIQAdministratorAccess` gives `admin`, anything else `viewer`. It is refreshed
when policies change.

**Optional ports.** An absent port does nothing: `revokeConnectedClients(userId,
reason, scope?)` (returns how many; a scope limits it to one workspace's clients),
`dropWorkspaceCustody(workspaceId, userId)`, `closeBilling(accountId, operationId)`,
`purgeEnvironments({ accountId, workspaceIds, operationId })`,
`deleteWorkspaceData(workspaceId)` (called before a personal workspace row is
deleted), `onWorkspaceCreated(workspaceId)` and `entitlements`. The web server
composes all but the last two in `server/provisioning-listener/cascade/`:
connected clients are revoked through the gateway that owns each one (under several
workspaces, the platform browser-trust authority lists a person's bindings and each
tenant is held without creating a missing root; under one, the workspace's own
gateway store), custody through the workspace manager's `dropUserCustody`, billing
through the commerce service when one is configured, and workspace data through
the manager's `deleteWorkspace`.

**The accounts panel under several workspaces** changes the membership in the
caller's workspace only: turning a person off suspends it, turning them on resumes
it, removing ends it, and a role change is `setPolicies`. An invite is resent, or
cancelled by deleting its account, only when the account exists for this workspace
alone; a pending invite of a person who is also in another workspace is cancelled
by removing the membership here. Turning off or deleting the account itself stays
with the operator's command line and the account holder. The members list
(`/api/accounts/members`) shows a membership suspended here as turned off, with the
role its kept policies give, so its row offers turning it back on; a removed one is
not listed. An organisation workspace's list is not read-only (`readOnly: false`);
a personal one is, having nobody else to change. Removal stays off in the list
(`canRemove: false`) under several workspaces until the panel's confirmation says it
ends this membership alone.

## Welcome and reset links

A link token is 32 random bytes, base64url (43 characters). Only its SHA-256 hex
digest is stored. The token travels once, in the fragment of the emailed URL,
`<publicOrigin>/welcome#token=...` or `/reset#token=...`, so it reaches no server
log or referrer. Welcome links live 24 hours and reset links 1 hour. Issuing a link
removes the account's earlier link of that purpose. A link is single use and bound
to its purpose.

`redeemWelcome` and `redeemReset` check everything before they consume the token,
so a weak password (under 12 characters) or a disabled account leaves it usable. A
string that is not 43 base64url characters is `invalid_link` without a store read,
and unknown, used and expired tokens share that one code. Both purposes set
`emailVerifiedAtMs` if it is unset, set the password, and revoke all the account's
sessions (which also drops each session's held-key cache, the legacy-key migration state).

The link is the authority for the new password, so it never asks for the old one.
The password is set through `PlatformIdentityPort.resetPassword`, which
works on a credential sealed before a restart (identity's plain `setPassword`
refuses one). Once the checks pass the token is reserved: it is consumed, so a
replay or a racing redemption is `invalid_link`. Once the password is set it is
recorded as one IAM allow of `platform:SetAccountPassword` on the account FRN,
with origin `provisioning`, `{policy: "welcome-link" | "reset-link", sid: null}`
and the account's user as principal (`account-link` when it has no workspace). If
setting the password, revoking the sessions or verifying the email fails, the
token is released and the error propagates, so the link works again until it
expires. A release that itself fails leaves the token used.

A welcome redemption carries the honoured `continueUrl`: a same-origin
`/connect/authorize` path, or null.

### Two-factor and PIN on a reset

These are the lead's decisions (t789-H, 2026-10-28). They cover every password that
provisioning sets through `resetPassword`: a welcome or reset link, and the
`setPassword` operation.

- **Two-factor (decided).** If an account has two-factor sign-in and its credential
  is sealed (not unlocked in this process, which is the usual state after a
  restart), the reset is refused and nothing changes. A link answers `two_factor`
  (403 on the pages) and its token is released. The operation answers `two_factor`
  (409). The authenticator secret is inside the seal, so the reset could only go
  ahead by turning two-factor off, and an emailed link or an operator command alone
  must never do that.
  - **Recovery:** a signed-in administrator resets the account from the panel
    (`identity-access` `set-password`, `setPasswordAuthorized`). That path rechecks
    the administrator's own password, PIN and two-factor first, and it leaves the
    account with two-factor off, to be set up again.
- **PIN (accepted).** A reset that replaces a sealed credential clears its PIN, as
  an administrator's reset does. PIN-gated actions then rest on the password until
  the person sets a PIN again.
- A credential unlocked in this process keeps its PIN and two-factor on any reset.

Core's own pages are in `apps/web/src/app/`.

| Route | What it does |
| --- | --- |
| `/welcome` | Reads `#token=` and clears it from the address bar at once. Asks for a password and confirmation, posts to `/welcome/submit`, then goes to the returned `continueUrl` or `/`. With no token or a bad one it shows a single message. |
| `/welcome/submit` | Refuses a cross-site request (403), requires JSON of at most 8 KiB and redeems the link. It then creates a session and opens the person's legacy Secret Keys with the new password, which only migrates keys stored before host protection (revoking the session if that fails), records the sign-in and sets the session cookie with the login route's options. Responses are `no-store`; only codes are echoed. |
| `/reset` | With no fragment, an email form posting to `/reset/request`, which answers the same for every address ("if an account uses that address, we sent a link"). With `#token=`, a new-password form posting to `/reset/submit`, then a link to sign in. A reset does not sign the person in. |

Both modes of the reset page warn that model keys saved under the old password
cannot be opened after a reset and must be added again, because the vault is sealed
under the password. The reset email says the same.

## EmailSender

`EmailSender` is `{ kind, send(message) }`. A message is a template name, a
recipient and string variables. A failed send throws, and the caller decides what
to do (provisioning reports it and carries on). A sender must never log the
variables, because a link variable holds the token.

| Sender | Behaviour |
| --- | --- |
| `none` (`NoneEmailSender`) | Discards the message. |
| `file` (`FileEmailSender`) | Writes one JSON file per message, `<ms>-<random>.json`, mode 0600, holding the template, the recipient and the rendered text. The default outbox is `<fluxiq>/platform/outbox`. |
| memory (`MemoryEmailSender`) | A test double that keeps its messages and can fail the next send. |

`STOCK_PLATFORM_EMAIL_TEMPLATES` gives a subject and text for every
`PANEL_EMAIL_TEMPLATES` name. `renderPlatformEmail` fills `{{name}}` from the
message's own properties only, and an unknown name becomes empty text.

| Template | Variables |
| --- | --- |
| `welcome` | `displayName`, `welcomeUrl`, `expiresInHours` |
| `account-exists` | `signInUrl`, `resetUrl` (links to `/` and `/reset`; no token) |
| `password-reset` | `displayName`, `resetUrl`, `expiresInMinutes` |
| `client-connected`, `credential-reused` | `displayName`, `clientLabel`, `manageUrl` (lane D sends these) |

There is no SMTP sender yet.

## Private listener

`apps/web/src/server/provisioning-listener/` is a second, private HTTP server for
the website backend. It is separate from the panel and the client gateway.

| Setting | Meaning |
| --- | --- |
| `FLUXIQ_PROVISIONING_TOKEN_FILE` | Path of the token file. Unset or blank: the listener is off. |
| `FLUXIQ_PROVISIONING_LISTEN` | Required when on: `host:port`. The host is an IP literal, a bracketed IPv6 address or `localhost`; a service name is refused. A wildcard host such as `0.0.0.0` is accepted (for a container). |
| `FLUXIQ_PROVISIONING_ALLOWED_CIDRS` | Comma list of allowed sources. Blank means the defaults. |

**Token file.** One or two non-blank lines, trimmed. Each token is at least 32
UTF-8 bytes (a 32-byte base64url token is 43 characters). Two lines allow rotation:
add the new token as a second line, switch the website over, then remove the old
one. Only SHA-256 digests are kept in memory. On a request the file's mtime and size
are checked at most every 5 seconds and the file is re-read when either changed. A
failed reload refuses every token, logs one warning without a secret, and tries
again on the next check. Comparison is constant time against every digest.

**Allowlist.** The defaults are loopback, `10/8`, `172.16/12`, `192.168/16`,
`fc00::/7` and the IPv4-mapped forms. A custom entry that is not private, or is not
a valid CIDR, stops startup with a `ProvisioningListenerConfigError`, whose message
names the setting and never holds a token. The source is always the socket's peer
address; forwarded headers are never read. Startup also refuses the panel port
(`PORT`, default 3000) and the client gateway port (`FLUXIQ_CLIENT_GATEWAY_PORT`,
default 4777).

**A request, in order.**

| Step | Refusal |
| --- | --- |
| Source not allowed | 403 `forbidden`, before the body is read |
| Rate limit (120 per source per 60 s) | 429 `rate_limited` with `retry-after` |
| Not `POST /provisioning/<operation>` of an HTTP operation | 404 `operation_unavailable` |
| Any `Origin` header | 403 `forbidden` |
| No valid `Authorization: Bearer` | 401 `unauthorized` with `www-authenticate: Bearer` |
| Not `application/json` | 400 `invalid_input` |
| Body malformed, or over 64 KiB | 400 or 413 `invalid_input` (a body over 1 MiB closes the connection) |
| Otherwise | `provisioning.run(operation, body, provisionerCaller(peerIp))`: 200, or the contract's status for the error code |

An unexpected failure answers 500 with the contract's `internal_error` and a
generic message that says nothing of the failure or the request. Every answer carries `cache-control: no-store` and
`x-content-type-options: nosniff`, and never a cookie or CORS header. The server
sets header, request and keep-alive timeouts and a header size cap, and `close()`
drains in-flight requests (10 seconds by default) before cutting connections.

**Logging.** One line per request: `[FluxIQ] provisioning <operation|-> <status>
<code|-> <n>ms`. The operation appears only if it is a known one. No token, email,
external id, body or caller-supplied path is logged.

The product does not start the listener yet (see [Not yet wired](#not-yet-wired)).

## Command line

`fluxiq accounts <operation> [flags]` runs the same operations for an operator. The
code is in `platform/provisioning/cli/`. The entry is
`packages/fluxiq/src/platform/provisioning/cli/main.ts`, and no package `bin`
points at it yet. Flags fill the operation's input (`--email`, `--display-name`,
`--external-id`, `--user-id`, repeated `--policy`, `--workspace`, `--reason`,
`--scope`, `--mode`, `--terms-version`, `--continue-url`, `--send-welcome`,
`--request-id`), and `--json` supplies the whole input, with flags overriding it. A
mutating operation gets a random request id unless one is given. `--workspace <id>`
fills `workspaceId` for every operation whose input names an existing workspace
(`setPolicies`, `addMember`, `suspendMember`, `resumeMember`, `removeMember`, read
from the contracts' input schemas), and `workspace` (`new` or an id) for
`createAccount`; `--workspace-id` always fills `workspaceId`. Exit codes: 0 ok,
1 a typed error or no answer, 2 usage.

The transport is chosen by environment. With both `FLUXIQ_PROVISIONING_LISTEN` and
`FLUXIQ_PROVISIONING_TOKEN_FILE` set, the command calls the running server's private
listener over HTTP with the first token in the file (a wildcard listen address
becomes loopback). With neither set, or with `--offline`, it runs in-process
against the data root (`--data-root`, else `FLUXIQ_ROOT`, else the current
directory) as `platform-admin`, and warns on stderr that the server should be
stopped. Setting only one of the two variables is a configuration error.

A password never comes from argv. It is read with `--password-stdin` or
`--password-file`, and a password inside inline `--json` is refused (`--json -`
reads the JSON from stdin). Over HTTP any input holding a password is refused
before a request, and `setPassword` answers that it needs `--offline`. A transport
failure prints one safe sentence, never a token or a body.

The offline composition uses SQLite repositories under the data root's databases
directory, the file email sender (or none with `FLUXIQ_EMAIL_SENDER=none`), a
persistent IAM audit file at `<fluxiq>/platform/iam-audit.sqlite`, the public origin
from `FLUXIQ_PUBLIC_ORIGIN` (default `http://127.0.0.1:3000`) and the
single-tenancy workspace id from `FLUXIQ_WORKSPACE_ID` (default `workspace-main`).
The web app's `getPlatformServices()`, in `provisioning-listener/platform-services.ts`,
builds the same composition once per primary FluxIQ instance. Its IAM audit store
and buffered sink belong to the host root and survive primary reloads, so tenant
registries keep writing to the same open sink. Runtime shutdown drains workspace
work, flushes the decision audit and closes its SQLite handle.

## Web workspace manager

`apps/web/src/lib/workspaces/` owns the web server's instances. `local` and
`self-hosted` keep the primary alone; `service` creates tenants on demand under
layout v3. `getFluxIQ()` still returns the synchronous primary, but no page or
route under `apps/web/src/app`, and not `lib/auth.ts`, may import it. Two scopes
replace it, and a test (`lib/platform/tests/scope-boundary.test.ts`) fails when an
app file imports `getFluxIQ` or `getFluxIQAfterReload` from `lib/fluxiq`.

- **Platform scope** (identity, sessions, login attempts, the owner claim,
  platform audit) goes through `platformScope()` in `lib/platform/`: a frozen
  `{ identityAccess, fluxiqDir, tenancy }`, never the instance, so code holding it
  cannot reach the primary's keys, gateway, API or paths. `lib/auth.ts` validates
  the session there, and presents the person's stored credentials only under
  `single` tenancy (`presentSingleTenantPanelSession`), where the primary is their
  workspace. No unlock step stands between a signed-in person and model access;
  under `multi` the program route and sign-in restore keys in the session's own
  workspace.
- **Workspace scope** (pairing approve and dismiss, a paired browser's first
  project, framework setup, onboarding) acts on the signed-in person's workspace
  through `workspaceRouteContext` or `workspaceFluxIQ`. `workspaceFluxIQ`
  validates the primary's session and leases the caller's workspace; on `service`
  it chooses their oldest active membership, breaking a creation-time tie by
  workspace id. Repository listing order never selects a workspace.

Sign-in, the welcome link and the owner claim restore saved keys through
`restoreLoginKeys(input)`, which resolves the session's workspace and leases it
under `multi`. That step is best effort: a failure there is logged by class and
never revokes the session or answers a sign-in failure. A tenant's held keys are
dropped when the platform identity revokes the session (sign-out), by a single
subscription per identity and custody made in `createTenantFluxIQ`.

`/api/framework/setup` is operator-only: the request guard answers 403
`operator_only` on every public profile, and under `multi` the route refuses in
code too, before reading its body, because the primary's root there holds every
tenant's workspace. Under `single` it acts on the one workspace and releases its
lease before a migrate or rollback reloads the primary.

The operator's own storage step is `fluxiq storage <inspect|setup|migrate|rollback>
[--data-dir <dir>]` (`packages/fluxiq/src/server/cli/storage/`), on the package's
`fluxiq` bin. The data directory defaults to `FLUXIQ_ROOT`, else `~/.fluxiq/data`.
It runs offline: it claims the data directory (`claimFluxIQDataRoot`, role
`fluxiq storage`) before opening anything and gives it up only once its instance
is closed, so while the web panel or `fluxiq dev` serves the directory it is
refused, naming that server, and changes nothing. The instance is opened as the
panel opens its primary (`FLUXIQ_HOST_MODULE`), so a domain's own legacy storage is
found and migrated too. It prints the result as JSON; exit 0 done, 1 refused or
failed, 2 usage. A hosted root starts at layout v3 and never needs the v1 to v2
migration; this is for a self-hosted or local operator with older data.

**A tenant's Identity Access.** A tenant instance has its own Identity Access
store, but its people sign in only through the platform's, which validates every
panel session. `createTenantFluxIQ` takes `identityDirectory` (the platform's
Identity Access, from `lib/fluxiq.ts`) and hands it to the tenant's service before
it serves anything (`identityAccess.directory.actOn`, set once, as the authority
owner is). The self-service endpoints then act on that directory, and only for the
caller, whatever role they hold in the workspace: `begin-totp`, `confirm-totp` and
`disable-totp` on their own user (another person is
`identity.directory_self_only`), `get-my-preferences`, `update-my-preferences`,
`recase-my-username`, and `revoke-session` of their own sessions, by raw id or by
the digest their own listing shows; the credential recheck is made there too.
`snapshot` lists the caller alone, with their role and their own sessions. The
member administration endpoints are denied by the guardrail's
`DenyLocalIdentityAdministration`. `revoke-session` is decided on the caller's own
user, so a person's own policy (`iam:RevokeSession` on their user) admits it; local
and self-hosted installs set no directory and keep every endpoint as it was,
member administration included.

The welcome and reset routes read a posted body only as a form (`FormRead`: a
tagged result of the parsed value or a refusal), so no posted field can pass for a
ready-made answer.

Tenant construction is shared per workspace id. Leases and the runtime's
`activity()` counts pin an instance: open project databases, admitted background
tasks, enabled interval tasks with a running scheduler outside maintenance, and
connected gateway sessions. Idle tenants are evicted after 15 minutes, then by
least-recent use when over the 100-entry cap (the primary counts and is never
evicted). `FLUXIQ_WORKSPACE_IDLE_MS` and `FLUXIQ_WORKSPACE_CACHE_MAX` override
these bounds. Busy entries may exceed the cap with an operator warning.

Eviction closes instance-owned resources while retaining its manager-owned
`HeldKeys`. Re-creation receives the same custody; deletion and shutdown revoke
it. Acquires re-check deletion and shutdown after every lifecycle wait. A failed
close blocks re-opening that root rather than overlapping its uncertain owner.
The host-domain probe is fully closed during asynchronous startup/reload before
the synchronous primary is created on that root; concurrent reloads share one
operation and shutdown prevents a replacement. Changing the host root requires
a runtime restart; reload refuses it before closing the current primary, keeping
tenant storage and audit ownership on one root.

**IAM options per workspace.** `lib/fluxiq.ts` gives each instance its `iam`
option from `workspaceIam(tenancy, workspaceId, deps)`
(`lib/workspaces/iam-options.ts`). Under `multi` (`service`) that is
`serviceWorkspaceIam`: decisions by the policies of the workspace's IAM store.
Under `single` (`local`, `self-hosted`) it is `{ workspaceId, audit }` only, so
decisions are made exactly as before, by the runtime's own profile and the
caller's permissions, and only the audit is added.

**Route decisions persisted on every profile.** Every instance records into
one `WorkspaceDecisionAudit` (`lib/workspaces/decision-audit.ts`), which wraps
the root-owned buffered sink (reached through a `DeferredIamAuditSink`, so the
platform services are composed on first use) in `IamDecisionAuditFilter`. It
persists each allowed decision of an action that changes state (a registry
endpoint at `Write` or `PermissionsManagement` level, or an app route whose
method is not `GET`) and every refusal, a refused read included. Allowed reads
are not persisted. The reads are the app routes' `GET` actions
(`appRouteReadActions()`), known from the start, and each instance's
registered `Read` and `List` actions, learned (`learn(registry)`) as the
instance opens and before it serves anything; until then an allowed decision
of its actions is kept rather than dropped. Recording never awaits, so no
request waits for storage. The Activity log reads these rows.

**Account holders' authority.** As each instance opens (the primary, each
reload and each tenant), `lib/fluxiq.ts` also hands its Identity Access
authority over account holders to provisioning:
`identityAccess.authority.holdElsewhere(platformAuthorityOwner)`
(`server/provisioning-listener/platform-authority-owner.ts`). A person "has an
account" when the platform store holds one for them, the same rule
`/api/accounts/members` uses. For such a person, `update-user` refuses a
sign-in name, role or sign-in on/off change with
`identity.authority_managed_by_provisioning` (a re-case of their sign-in name,
the same address, is not a change: an administrator may make it, and the
person themselves through `recase-my-username`), and the identity `snapshot`
endpoint marks them `authorityHeldElsewhere`, so the Security sign-in page
offers none of those controls and says "Managed under Access" instead. Their
role and on/off are changed through provisioning (`setPolicies`,
`disableAccount`, `enableAccount`), and their sign-in name stays their account
email. Installing the owner as each instance opens, not lazily, leaves no
window in which such a change gets through.

## Model keys

**An authenticated client is usable without a second unlock.** Approval authorizes
that client immediately. Core and the extension do not add a password dialog,
first-unlock flag, unlock ticket or client-specific key lock. The client can use
its person's configured, enabled model keys within current IAM policy, including
keys added after approval. Reconnect and Core restart do not require another
approval or a panel session to remain open. Signing out of a panel ends that
panel's authority; it does not partially disable an independently approved client.

Authentication is still checked for every use. `authenticatedModelKeyPorts`
resolves the actual ready gateway session to its trusted client, without borrowing
another panel session. `localSecretKeyUseAuthority` validates the current session
or trusted client, enabled identity, current role and `secrets:UseKey`. Hosted
tenants use the primary identity authority and current account/membership checks.
An authorization is short-lived and single-use; consuming it checks current
authority and the key's current contents again. Revocation, account disablement,
membership removal and lost permissions deny access, including authorizations
minted before those changes. A model-use authorization is not a plaintext-key
management authorization.

An explicit Flow key never silently changes to another key. Implicit selection
tries the person's enabled provider-compatible keys; unavailable stored material
may move selection to the next compatible candidate, but an authority denial is
not bypassed. Ownerless legacy records are not assigned to someone merely because
they can name the record or share its workspace.

### Durable protection and legacy recovery

Records retain their password-derived encryption seals. Core additionally wraps
the verified per-record data key under a host protection key, authenticated to the
store identity, owner, record and current ciphertext digest. The wrap is durable;
normal authenticated use therefore does not depend on a password being held in
process memory. A credential may also retain its existing encrypted custody boxes.
Issuance persists the required holder before publishing a hosted credential, and
rotation preserves the existing pending/current generation and lost-reply rules.
Only the exact validated approving session may delegate its own proven material.

Local persistent Windows installations protect the host keyring with DPAPI for
the current OS user. POSIX installations use a private owner-only file. These
protect separately stored database ciphertext, not against access as that same
OS account. Memory-only runtimes have ephemeral protection. Service deployments
require the explicitly mounted keyring selected by
`FLUXIQ_SECRET_KEYS_KEYRING_FILE`; they do not silently generate a replacement.
Back up the keyring together with the database and retain every key version still
needed by stored wraps. A missing initialized local keyring is a recovery problem,
not a reason to create a new master and pretend existing records remain readable.

Existing owner-stamped records migrate when legitimate password or credential
material proves their data key. Normal login restores that material in the selected
tenant using primary identity. Proven material can repair an unavailable old wrap
under the configured current host key; it cannot create missing authority or infer
an owner. There is no automatic key retirement command: retain older key IDs until
all affected records have been migrated and verified.

Snapshots expose safe `availability` metadata rather than `unlocked`,
`lockedBecause`, `lockedClients` or tickets. Unavailable causes are distinct:
`legacy_recovery_required`, `host_protection_unavailable`, and `ciphertext_invalid`.
A missing provider configuration is a setup issue; an unavailable old ciphertext
requires recovery or replacement; neither means the client's connection is locked.
Readiness considers enabled supported model keys belonging to the caller and
ignores admin-visible foreign keys. Legacy `unlocked: false` metadata is treated
as unavailable/upgrade-required, never as permission to prompt for a new unlock.
Historical wait records and compatibility types can still be read, but active
runtime composition does not produce a first-unlock task wait or unlock CTA.

Plaintext-key reveal remains a separate management action. It requires fresh
password authentication against the current identity authority, matching the
acting user/session, and current `secrets:RevealKey` authority. Its internal proof
is short-lived and one-use; a model call cannot use it to return a key to a client.

### The workspace's assistant key

The assistant uses the workspace's selected assistant/default key. Another
person's key pays only when an authorized workspace chooser selected it **and**
the key's holder explicitly offered it. Adding the first key or inheriting a
default does not create either consent. `offer-key` is restricted to the holder;
a paired client and an administrator cannot offer someone else's key.

Every provider use re-resolves the current choice and offer, and checks the
sender's `studio:SendPanelMessage` authority. The use retains the sender as its
principal and identifies the holder only as the authorized payer. It does not
borrow the holder's live panel session. Withdrawal, deletion, disablement or a
changed key/model invalidates the old binding; the call does not silently charge
another key. This assistant-only delegation does not authorize arbitrary Flow
use or expose the key to the sender.

`get-assistant-model` exposes the selected provider/model and choice/offer state;
key snapshots mark ownership with `heldByYou`. Workspace-wide choices remain IAM
workspace actions (`secrets:SetDefaultKey`, `secrets:SetAssistantModel`), distinct
from a person's own key management under `OwnData`.

Standing unattended cloud grants are a separate incomplete capability. Existing
Flow result-check metadata is not a durable, revocable, concurrency-safe spending
grant. The new authenticated access authority refuses a standing principal until
that grant service exists; this work does not claim unattended paid execution.

**A paired credential's life slides, and a rotation is not over until it is confirmed**
(`client-gateway/service/trusted-clients.ts`). It lasts 60 days from its last use,
renewed by every reconnect and, at most one write a day, by any request, so a browser
in regular use never pairs again. A reconnect rotates it, and the new one is sent once,
over a socket that can drop as it is sent. So the one before stays valid until the new
one is confirmed, and at most 14 days from that rotation; presenting it again cannot
stretch that. Confirmation is the client saying it stored the new one
(`client.credential_received`, sent after its token storage has written) or any use of
the new one. Once confirmed, the old one is refused for good, and its wrap is deleted
with `confirmed`. Credential custody follows that expiry; every model use still rechecks current
authority.

**Session revocation.** The identity-access service gained `revokeUserSessions(
userId)` (it reloads from the store first, so sessions minted by another instance
are found), `deleteUser(userId)` (removes the user, credential and sessions; refuses
the last enabled administrator) and `subscribeSessionRevocation(listener)`, plus a
`sessionRevocationSubscribers` option. `revokeSession`, `revokeUserSessions` and
`deleteUser` tell every listener the raw session id and who revoked it
(`IdentitySessionRevoker`: a user id and whether they are an administrator). A
failing listener does not stop the others and the session stays revoked.
Sessions are stored by digest only, so the service remembers the raw id of each
session it minted or was shown, in memory, pruned on expiry, never stored.

**Who may revoke.** `revokeSession(target, revoker?)` takes a raw id or, for an
administrator only, `{ digest }`: the id the snapshot lists, so no raw id ever
leaves the server. A named revoker who is not an administrator may revoke only
their own session. With no revoker (a sign-out presenting its cookie), the
revoke is announced as the session's own user; a raw id the service does not
know is announced to no one. `revokeUserSessions(userId)` and `deleteUser`
announce each session as its own user. The admin `revoke-session` endpoint
(`identity.manage`) takes exactly one of `sessionId` and `sessionDigest`, and
passes the caller as an administrator by that permission check.

**Wiring.** `createGlobalProgramRuntime` subscribes
`secretKeys.revokeSessionUnlock(sessionId, revoker)` to these revokes, so an
admin revoke, a sign-out, a reset and a deletion clear the held-key cache (the legacy-key migration state;
model use is authorized per call and does not read it).
`revokeSessionUnlock` drops an unlock only for the user it belongs to or an
administrator; anyone else is refused and the unlock kept, so knowing a session
id is not enough. The sign-out route no longer drops the unlock itself. Likewise
`createSessionRevealAuthorization` named with another user's session refuses
without dropping that user's unlock. The runtime also passes the resolver a
`flowSecretKeyId` lookup (it reads the Flow, so a build uses the Flow's own key)
and `instanceHost`, the host of `FLUXIQ_PUBLIC_ORIGIN` when set.

## Panel product manifest and platform hooks

A downstream product brands the panel without forking it. Everything lives in
`packages/fluxiq/src/platform/panel/` (subpath `fluxiq/platform/panel`; `apps/web`
never imports `@fluxiq/contracts`).

- **Host modules.** `FLUXIQ_HOST_MODULE` is a comma list of ES module paths.
  `loadPlatformHostModules` imports each in order and calls its
  `registerFluxIQPlatform(platform)`; the web app does this lazily through
  `ensurePlatformModulesLoaded()` (`apps/web/src/app/product/`, Node runtime
  only, memoised on `globalThis`). Concurrent callers share the same load;
  failures are retained so partial registrations cannot run again. The
  instrumentation hookup comes later.
  The SDK build re-emits its native importer with
  `packages/fluxiq/tsconfig.runtime-imports.json` after the ordinary library
  compilation and before declaration validation and runtime identity stamping.
  That project owns only `import-host-module.ts`: its already-resolved file URL
  keeps the original module identity, and its bundler-ignore directives remain
  on the native `import()` argument. TypeScript's normal extension rewriting
  would put those directives inside a helper and make a production Turbopack
  build replace the import with a module-not-found failure. The final pass is
  forced on each SDK build so the preceding compilation cannot leave that
  rewritten importer behind; both projects' state participates in the build
  cache. Registration ordering, shared in-flight loads, and retained failures
  stay with `loadPlatformHostModules`.
- **The registry** (`getPlatformRegistry()`, on `globalThis`) holds the product
  (`setProduct(manifest, { assetsDir })`, validated by `panelProductSchema`,
  once per process), the hooks (`account.created`, `workspace.created`,
  `account.disabled`, `account.deleted`, `client.connected`, `client.revoked`;
  asynchronous, failure-isolated, logged by name), email templates, and the
  human-check, billing and entitlement ports.
- **Branding.** `panelBranding(product)` gives name, logo, favicon, accent CSS
  variables, links and sign-in copy, or the stock values without a product.
  Accents must pass `checkPanelBrandContrast` against the panel's surfaces.
  The root layout reads it on the server (`generateMetadata`, `<html style>`),
  so no page flashes stock branding, and hands it to client components through
  `PanelBrandingProvider`/`usePanelBranding()`, whose default is the stock
  branding. With no product the markup and requests are unchanged.
- **Assets.** `GET /product/assets/<name>` serves only a name the manifest
  declares (`logo`, `favicon`, `signInArt`) from the registered `assetsDir`;
  anything else is a bare 404. Types by extension, `nosniff`, one-hour public
  cache, and a locked-down CSP on SVG. The route is outside `/api` and the
  middleware does not gate it, so it works signed out.
- **Onboarding.** `panelOnboardingCards` feeds the signed-in home
  (`product/OnboardingCards.tsx`): "Get the extension" from the manifest's
  stores, and "Add your model key" while the secret-keys snapshot is empty.
  Cards render only when a product is registered.

## Not yet wired

- **A startup refusal** of an undeclared registration under public profiles:
  only the completeness test enforces declarations.

- **No package `bin`** launches `fluxiq accounts`.
- **Routing.** Whatever gates unauthenticated visitors must allow `/welcome`,
  `/welcome/submit`, `/reset`, `/reset/request` and `/reset/submit`. No middleware
  was found at `apps/web/src`, and the existing page gating was not checked.
- No SMTP sender, and no rate limit or human check on the welcome and reset pages.
- **Environments in the deletion cascade.** `purgeEnvironments` is wired as a no-op
  until the web server composes the environment controller.

## Known gaps

- **`FluxIQUserAccess` refuses workspace-wide reads it cannot filter.** On
  `service` a hosted user is refused the endpoints that act on the whole
  workspace without a per-item filter (the program snapshot, categories, the
  client-gateway listings, recordings across projects, signal registries) and
  the routes for pairing approval, the Studio context, trace upload (no owner
  resolver for connected clients yet) and the program directory. Each needs a
  per-item filter or a narrower resource before the hosted panel can offer it.
- **Projects created without creator recording** (a chat or a schedule calling
  the service directly without the trusted host helper) get the default owner,
  not their creator.
- **No fast path on `service`.** The guardrail's `Deny` disables the
  full-access shortcut, so every hosted list is decided item by item.
- **Routes are not in the generated catalog**, which lists endpoint sources
  only; adding them regenerates `@fluxiq/contracts`' `actions.generated.ts`.
- **Catalog resource types** stay `["*"]` and `["program"]`: the declared
  `resource.types` are not yet written to the generated catalog (same
  regeneration).
- **Generated-list policies do not re-version.** `FluxIQReadOnlyAccess` and
  `FluxIQBrowserSession` change when the lists regenerate, but stay at `v1`;
  no check enforces a bump.
- **`platform:*Account*`** in the provisioner matches the ten provisioning
  actions of the frozen contract, every one of which names `Account`.
- **Audit.** Non-decimal request ids are costly; multiple processes writing one
  audit file, and expiry over a full 90 days of data, are untested. The
  `hid` column added to an existing audit file on open is untested with two
  processes opening the same file at once.
  Allowed rows flush up to 1 second after denials, so store order within one
  second is not call order.
