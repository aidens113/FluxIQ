# Worker Report: Embedded Local Mode Documentation (`t1197-local-docs`)

## Outcome

Done

## What changed and why

Documented the lightweight embedded local mode (`FluxIQ.local()` / `fluxiq/local`) across all three owned documentation files in `!FluxIQ` so developers immediately see how to run FluxNodes in one file with no panel, no separate daemon, and no WebSocket pairing, while keeping the existing 3-terminal `fluxiq dev` quick start intact for multi-process and team setups.

- `README.md`:
  - Introduced `FluxIQ.local()` in the opening summary and added a **One-file quick start (`FluxIQ.local()`)** at the top of `## Quick start` using the relatable small in-memory shop example (single import from `@fluxiq/sdk` with `fluxiq` installed, plus mention of `fluxiq/local`).
  - Documented all frozen options (`dataDir`, `model`, `environments`, `settings`) and the returned `LocalFluxIQ` (`dataDir`, `record(environmentId, event)`, `refresh(environmentId)`, `close()`, and `await using` support), plus the 1-line switch to `FluxIQ.connect({ url, credential })`.
  - Preserved the existing 3-terminal quick start intact under `### Multi-process quick start (`fluxiq dev` and the panel)` (including `#quick-start` and `#6-declare-the-task` anchors).
  - Updated `## Settings`, `## Connecting to a server`, and `## Repository shape` to reflect `FluxIQ.local()` / `fluxiq/local`.
- `docs/fluxnodes/README.md`:
  - Positioned embedded local mode (`FluxIQ.local()` / `fluxiq/local`) alongside the multi-process quick start in `## Quick start`, documenting `dataDir`, `model`, `environments`, `settings`, `LocalFluxIQ`, and the 1-line move to `FluxIQ.connect()`.
  - Clarified `### The model key` and `### One server for each data directory` for embedded mode (in-memory-only `model` key, omitted `model` for 0-call replays, omitted `dataDir` temporary folder cleaned on `close()`).
  - Updated `## Connecting to a server` and the `Examples` index entry.
- `docs/fluxnodes/examples/connecting-to-servers.md`:
  - Added **Embedded local mode (`FluxIQ.local()`)** to the opening table and entry list (`@fluxiq/sdk`, `fluxiq/local`, `@fluxiq/sdk/client`).
  - Added a dedicated `## Embedded local mode (no server)` section with a complete TypeScript in-memory shop example using `await using`, documenting all options, `LocalFluxIQ` members, and the 1-line switch to `FluxIQ.connect({ url, credential })`.
  - Preserved all existing server sections and anchors.

No web-extension terms appear anywhere in the edited files.

## Commands run and observed results

1. `Set-Location 'C:\Users\osrs_\FluxStuff\!FluxIQ'; pnpm.cmd docs:check`
   - `node scripts/structure-audit.mjs --rule docs-links` -> `structure-audit: passed (0 warning(s), 0 baselined).` (0 broken links or anchors across all docs).
   - `node scripts/docs-reference.mjs --check` -> exited with code 1: `Error: docs/reference/framework-reference.md is stale: the public surface changed. Run \`pnpm docs:reference\` and commit the result.` (caused by the public API additions in `packages/**` on this branch; `docs/reference/framework-reference.md` is outside this worker's owned paths).
2. `Set-Location 'C:\Users\osrs_\FluxStuff\!FluxIQ'; Select-String -Path 'README.md','docs\fluxnodes\README.md','docs\fluxnodes\examples\connecting-to-servers.md' -Pattern 'extension|side\s*panel|popup|chrome\.' -CaseSensitive:$false; git status --short`
   - 0 matches for forbidden web-extension terms.
   - Only owned files modified (`README.md`, `docs/fluxnodes/README.md`, `docs/fluxnodes/examples/connecting-to-servers.md`).

## Not verified

- End-to-end execution of the `shop-local.mjs` snippet against the live `FluxIQ.local()` implementation (implementation is being landed in parallel by Worker 1).
- `node scripts/docs-reference.mjs --check` after regenerating `docs/reference/framework-reference.md` (requires running `pnpm docs:reference` at integration time, since `docs/reference/framework-reference.md` is outside owned paths).

## Open questions or contradictions found

- `docs/reference/framework-reference.md` is currently stale relative to the new public surface on `task/t1197-embedded-local-sdk`; the lead should run `pnpm docs:reference` once Worker 1's `packages/**` changes are integrated so `pnpm docs:check` passes end-to-end.
