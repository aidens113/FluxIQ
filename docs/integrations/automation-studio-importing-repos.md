# Recording Domains And Importer Internals

If you are connecting an environment to FluxIQ (an app, an Android
device, a desktop program), you do not need this page. Define the
environment once with `defineEnvironment` and read
[Defining an environment](../fluxnodes/guides/defining-an-environment.md).
FluxNodes are the only way to use FluxIQ, and an environment plugs in through
that one definition.

This page describes what sits underneath. It is for people working on Core
itself, or reading a stored recording.

## What registerEnvironment Compiles Into

`registerEnvironment` (from the `fluxiq` package) takes a defined environment
and registers six things on a FluxIQ instance:

- a domain;
- the domain's inputs and outputs;
- a recording domain;
- the native node runtime;
- a runtime adapter;
- the evidence runtime the model works through.

The recording domain is registered with
`AutomationStudioService.registerRecordingDomain`, which still exists. An
environment does not call it. The environment's own declaration (its nodes,
attributes and actions) produces the recording domain, so the two cannot drift
apart. Registering an environment is refused if a recording domain with its id
already exists.

Earlier versions asked an importing repository to write reducers, state
element descriptors and visual frames by hand. That path is replaced by the
environment definition: you declare nodes with attributes, each attribute with a
matching weight and an optional `showToModel` flag (default `true`; opt out with `false`). Core scores the attributes and
mints the node ids. The model sees only ids, the shown attributes, and each node's actions.

## How Recordings Are Mined

FluxIQ mines each normalized recording in layers:

```text
facts
  normalized events and state deltas
observations
  readable action and state observations
state-action correlations
  state present before actions and state changed after actions
claims
  inferred preconditions, effects, waits, transitions and candidate targets
```

State evidence stays a separate layer from action mapping. An action-role input
is never reclassified as state. It stays raw action evidence, and state-role
observations supply the state evidence.

FluxIQ stores the observation and a node's use of it as separate things. A
state fact reference names the snapshot namespace and path, the time and the
source evidence. A node evidence binding says how one node uses that fact. The
same fact can therefore be a precondition for one node and an expected effect
for another without rewriting the original observation.

## Storage

The mined layers are internal files owned by each recording:

```text
recordings/sessions/{recordingId}/derived/
  index.json
  normalization/
    timelines/{normalizedTimelineId}.json
    reviews/{reviewId}.json
  evidence/
    mining-runs/{miningRunId}.json
    facts/{factId}.json
    observations/{observationId}.json
    correlations/{correlationId}.json
    claims/{claimId}.json
  proposals/
    {proposalId}/proposal.json
    {proposalId}/flow.json
```

Project indexes live under `indexes/` and hold references only. Deleting a
recording removes its session folder and everything derived from it.

## Native Node Runtimes

The native node runtime runs trusted code nodes that an importing package
declares. It is trusted-local Node.js, not a sandbox. Permission checks are an
authorization and audit boundary. They cannot contain a malicious module that
uses Node.js globals directly, so bind only code you trust as much as the
application itself.

A host module named by `FLUXIQ_HOST_MODULE` is loaded once when the panel's
server starts. Build it as an ES module and import only public entry points
such as `fluxiq` or `fluxiq/automation`, never paths under `dist/`.

Code nodes cannot emit output-action effects, and neither native nor code nodes
can turn an action-bound input into state.

## Related

- [Defining an environment](../fluxnodes/guides/defining-an-environment.md)
- [Replay and offline building](../fluxnodes/guides/replay-and-offline-building.md)
- [Client gateway transport](client-gateway-websocket.md)
