# Iteration 2 — Core Wave 1 WS-3: Structural Working Memory

- **Date:** 2026-12-25
- **Role:** `worker-heavy` (Gemini 4 Neon High)
- **Owned paths modified:**
  - `packages/fluxiq/src/runtime/connections/working-memory/ingest.ts`
  - `packages/fluxiq/src/runtime/connections/working-memory/grid-structure.ts` (new)
  - `packages/fluxiq/src/runtime/connections/working-memory/repeating-groups.ts` (new)
  - `packages/fluxiq/src/runtime/connections/working-memory/tests/ingest.test.ts`
  - `packages/fluxiq/src/runtime/connections/working-memory/tests/structure.test.ts` (new)
- **`scripts/structure-audit/bounds-register.json`:** Not modified (zero fixed numeric bounds added).

## Outcome

Done. Replaced `O(k²)` all-pairs `sibling_of` emission with `O(k)` `child_index` / `next_sibling`, added domain-neutral `rowspan`/`colspan` grid occupancy extraction (`grid_row_index`, `grid_col_index`, `grid_header_cell`, `grid_cell`, `cell_header`), and integrated Core's existing `environmentViewRunsOf` / `environmentRecordWidth` to emit `repeating_group`, `record_member`, and deep `record_owner` links. Zero web vocabulary introduced; all 16 tests in `working-memory/tests/` pass and `structure-audit` reports zero violations in `working-memory/*`.

## What Changed and Why

### 1. Eliminated `O(k²)` `sibling_of` blow-up (`ingest.ts`)
- Replaced `emitSiblings` (all-pairs `sibling_of`) with `emitOrderedSiblings`:
  - `child_index(nodeId, index)` — 0-based integer string literal (`obs.nodeId = nodeId`), emitted for every root node and every child node.
  - `next_sibling(prevNodeId, nextNodeId)` — immediate adjacent sibling link (`obs.nodeId = prevNodeId`).
- **Repo-wide read-only search for `sibling_of`:**
  - `packages/fluxiq/src/runtime/connections/global-model/` (including `trained-v1.json`): **0** rules reference `sibling_of`.
  - Rest of `packages/fluxiq/src/`, `packages/contracts/src/`, and `apps/web/src/`: **0** rules reference `sibling_of`.
  - `packages/fluxiq/src/runtime/connections/learning/specialize.ts:33`: lists `"sibling_of"` in `LOW_SIGNAL_PREDICATES` (so guard synthesis ignores it; WS-4 or learning cleanup can optionally add `"child_index"` / `"next_sibling"` if desired or drop `"sibling_of"`).
  - `packages/fxkm/src/runtime/arena.rs` & `packages/fxkm/src/runtime/engine.rs`: implement virtual zero-allocation `sibling_of` over the intrusive child list (does not consume TS `ingest.ts` observations).
  - `packages/fluxiq/src/runtime/connections/working-memory/tests/ingest.test.ts`: only test asserting `sibling_of`; updated to assert `sibling_of` length `0` and verify `child_index` + `next_sibling`.
- Because zero L1/L2 rules query `sibling_of` and Core follows no-backward-compatibility, `ingest.ts` no longer emits `sibling_of` at all.

### 2. Repeating Groups & Deep `record_owner` Links (`repeating-groups.ts`)
- Imports `environmentViewRunsOf` (which delegates single-shape alternating stretches to `environmentRecordWidth`) from `../../environment-nodes/view/runs/index.ts` via its directory barrel. Derives entry type via `Parameters<typeof environmentViewRunsOf>[0][number]` so `environment-nodes/view/entry.ts` is never imported past its barrel.
- Computes structural shapes solely from `exposedAttributes` and `actions` (never `node.ref` or secret values):
  - Picks primary kind attribute by preferring declared `modelFormat === "value"` (non-state, non-ref, exposed to reasoner; preferring `showToModel !== false`), falling back to neutral `role`/`kind`/`type`/`nodeType`/`node_type`, then sorted exposed non-state attribute names.
  - Encodes non-unit `colspan`/`rowspan` in shape suffixes so alternating spanned layouts remain distinct.
  - Includes grandchild shapes in `parts` so uniform wrapper cells (`row -> cell -> content`) still distinguish alternating row templates (`title` vs `meta` vs `spacer`).
  - Adds `child_count:<n>` to `parts` only for grid row nodes (`isGridRowRecord`) so 3-cell / 2-cell / 0-cell alternating rows are distinguished even without grandchildren, without disturbing `W = 1` card lists.
- Splits sibling lists around header rows (`isGridHeaderRowRecord`) so a leading header row never pollutes repeating data-record offsets.
- Skips `repeating_group` detection on direct children of grid data rows (`isGridDataRowWithCells`) so columns of one record are not misclassified as separate repeating records.
- Only emits groups for runs with `run.length >= 2` (so standalone headings/controls produce zero noise).
- Propagates `record_owner` via an iterative stack walk from every member node through all descendants at arbitrary depth, emitting for every enclosing `repeating_group` so outer record ownership is preserved even when sibling leaf nodes inside a member share the same shape (e.g., sibling `score` and `comments` metrics inside a `meta-cell`).
- **Emitted predicate contracts (all index/offset/width literals are integer strings):**
  - `repeating_group(parentId, groupId, width)` — `parentId` is container `nodeId` or `"view_root"` for root-level runs; `groupId` is deterministic `grp_<firstMemberNodeId>`; `obs.nodeId = groupId`.
  - `record_member(groupId, memberNodeId, offset)` — 0-based `offset` string; `obs.nodeId = memberNodeId`.
  - `record_owner(descendantNodeId, groupId)` — emitted for member itself and every descendant; `obs.nodeId = descendantNodeId`.

### 3. Domain-Neutral Grid Structure (`grid-structure.ts`)
- Strictly domain-neutral roles (zero web vocabulary):
  - Grids: `grid`, `data_grid`, `datagrid`, `matrix`, `sheet`, `spreadsheet`, `treegrid` (plus implicit containers holding rows/rowgroups, and root-level grids under `"view_root"`).
  - Row groups: `rowgroup`, `row_group`, `header_group`, `body_group`, `footer_group`, `grid_header`, `grid_body`, `grid_footer`.
  - Rows: `row`, `data_row`, `grid_row`, `header_row`, `column_header_row` (plus implicit containers with cell children).
  - Column header cells: `columnheader`, `column_header`, `header_cell`, `grid_header_cell` (and `header` only inside a row).
  - Row header / data cells: `rowheader`, `row_header`, `cell`, `gridcell`, `grid_cell`, `data_cell` (plus cells with explicit `rowIndex`/`colIndex`/`rowspan`/`colspan`/`header` exposed attributes inside a row).
- Parses integer or numeric-string `rowIndex`/`row_index`/`rowindex`, `colIndex`/`col_index`/`colindex`, positive integer `rowspan`/`rowSpan`/`row_span`, `colspan`/`colSpan`/`col_span` (default `1`), and explicit `header`/`headerText`/`header_text`/`columnHeader`/`column_header`.
- Collects rows (descending through `rowgroup`, isolating nested `grid` containers so they analyze independently), sorts stably by `(rowIdx, originalOrder)`, and runs a two-pass occupancy matrix:
  - Pass 1 places cells skipping occupied `(rowIdx, colIdx)` slots (so body `rowspan` shifts subsequent row cells right), occupies `(rowIdx + dr, startCol + dc)` for `rowspan × colspan`, and records column header entries for header rows (`inHeaderSection`, `header_row` role, or all children are column header cells).
  - Pass 2 resolves `cell_header` from explicit cell header attributes plus all covering column headers (deduplicated per `(cellNodeId, normalizedText)`).
- Header text extraction checks exposed `header`/`headerText`/`header_text`/`label`/`text`/`name`/`title`/`value` on the header cell first, else iteratively collects descendant text fragments in document order, normalized with `.trim().toLowerCase().replace(/\s+/g, " ")`.
- **Emitted predicate contracts:**
  - `grid_row_index(nodeId, rowIdx)` — emitted once per row and once per cell origin row.
  - `grid_col_index(cellNodeId, colIdx)` — emitted for each column slot spanned by the cell.
  - `grid_header_cell(gridId, colIdx, headerNodeId)` — emitted for each column slot covered by a header cell (deduplicated).
  - `grid_cell(rowId, colIdx, cellNodeId)` — emitted for each occupied `(rowId, colIdx)` slot whose row exists in the grid (deduplicated).
  - `cell_header(cellNodeId, normalizedHeaderText)` — emitted for each distinct covering normalized header text (and explicit header attr if present).

### 4. `showToModel === false` vs `isAttributeExposedToReasoner` Alignment
- Checked contract source: `packages/contracts/src/environment-nodes/attributes/declaration.ts:18` explicitly mandates:
  `exposeToReasoner?: boolean; /** Exposed to the symbolic reasoner unless explicitly false. Defaults to true even when showToModel is false. */`
  Confirmed by `reasoner-exposure.test.ts:8` and `reasoner-flags.test.ts:51`.
- `ingest.ts`, `grid-structure.ts`, and `repeating-groups.ts` all gate solely on `isAttributeExposedToReasoner(declaration)` (plus secret stripping), so internal structural attributes declared with `showToModel: false` (`role`, `rowIndex`, `colIndex`, `rowspan`, `colspan`, `header`) remain visible to the symbolic reasoner unless `exposeToReasoner: false` or listed in `node.secret`.
- `structure.test.ts` explicitly verifies `showToModel: false` attributes drive grid/group extraction while `exposeToReasoner: false` and `secret` attributes are withheld from observations.

### 5. Unit Tests (`working-memory/tests/`)
- Updated `ingest.test.ts` for `O(k)` `child_index` / `next_sibling` and zero `sibling_of`.
- Added `structure.test.ts` covering:
  1. Paired 3-row `title` + `meta` + `spacer` grid (`W = 3`, 12 records), leading header-row isolation, no fake column-as-record groups on data-row cells, offsets `0/1/2`, and outer `groupId` propagation even when `score-badge` and `comments-badge` share `role: "metric"`.
  2. Multi-row merged `colspan`/`rowspan` headers (`Mission rowspan=2`, `Crew colspan=2` over `Commander`/`Pilot`, `Duration (hrs) rowspan=2` with nested label text), body `rowspan=2` shifting row 3 cells right, body `colspan=2`, explicit `colIndex: 3` + `header`, and `exposeToReasoner: false` / `secret` withholding.
  3. Nested 5-level card subtree (`card -> panel -> region -> group -> metric`) propagating `record_owner` to each card's `groupId`.
  4. 200-item flat list asserting `sibling_of = 0`, `child_index = 201`, `next_sibling = 199`, `repeating_group = 200`, `record_member = 200`, `record_owner = 200`, total observations `< 3,000` (vs old `39,800` `sibling_of` facts alone), boundary `next_sibling` links, and zero secret/ref/unexposed leakage.

## Commands Run and Observed Results

1. `pnpm --filter fluxiq exec vitest run src/runtime/connections/working-memory/tests/ --pool=forks --poolOptions.forks.singleFork` (first run)
   - Exit 1: 4/5 files passed (15/16 tests). `structure.test.ts` failed on `expect(repeatingGroups).toHaveLength(12)` receiving `36` (12 outer `W = 3` grid groups + 24 inner `W = 1` groups from the two sibling `metric` badges inside every `meta-cell`).
   - Updated test assertion to filter `gridGroups` by `parentId === gridId` (verifying length 12, `width = "3"`, offsets `0/1/2`, no fake cell-column groups, and outer `groupId` preserved on `score-badge` / `comments-badge` via `toContain`).
2. `pnpm --filter fluxiq exec vitest run src/runtime/connections/working-memory/tests/ --pool=forks --poolOptions.forks.singleFork` (second run)
   - Exit 0: `Test Files 5 passed (5)`, `Tests 16 passed (16)`, Duration `4.35s`.
     - `structure.test.ts` (4 tests) 100ms
     - `trends.test.ts` (4 tests) 7ms
     - `ingest.test.ts` (3 tests) 5ms
     - `state-diff-causal.test.ts` (2 tests) 5ms
     - `state-diff.test.ts` (3 tests) 3ms
3. `node scripts/structure-audit.mjs`
   - Exit 1: `structure-audit: 4 violation(s) across 1 rule(s).`
   - **0 violations in `working-memory/*`** (only advisory `>400` line warnings on `grid-structure.ts` 617, `ingest.ts` 461, `tests/structure.test.ts` 478, and pre-existing `trends.ts` 493).
   - All 4 `FAIL [bounds-register]` entries are in parallel Lane B's files: `grounding/duration.ts:28,29` and `grounding/relative-time.ts:35,36` (not touched).
4. `pnpm --filter fluxiq exec tsc --noEmit`
   - Exit 1 (code 2): **0 errors in `working-memory/*`**.
   - 9 errors exclusively in non-owned files consuming parallel Lane A's new `ForEachGoalSpec`: `model-db/slice-builder.ts:131`, `chunking/generalize.ts:479-481`, `knowledge-base/in-memory-provider.ts:240`, `planner/goal-check.ts:173,187,198,201`.
5. `git status --short` (read-only)
   - Confirmed only owned WS-3 files were created/edited (`ingest.ts`, `grid-structure.ts`, `repeating-groups.ts`, `tests/ingest.test.ts`, `tests/structure.test.ts`).

## Not Verified

- Did not run Vitest suites outside `working-memory/tests/` because parallel lanes are actively editing `goals/*` and `grounding/*` (and `tsc` currently reports `ForEachGoalSpec` exhaustiveness errors in `chunking/`, `knowledge-base/`, `planner/`, `model-db/`).
- Did not inspect or modify Rust `packages/fxkm/` internals beyond a read-only search for `sibling_of`.
- Did not inspect the downstream Web Extension repo (`D:\FluxIQWebExtension-Connections-Experimental`) for any external `sibling_of` rules.
- Did not run live Chrome Lab benchmarks (outside WS-3 scope).

## Open Questions or Contradictions Found

1. **TS vs Rust `showToModel` divergence (`fxkm-runtime-session.ts:146-148`, flagged for WS-7):** `packages/fluxiq/src/framework/persistence/automation/connections/model-db/fxkm-runtime-session.ts` defines `isAttrAllowedOnWire` as `decl !== undefined && isAttributeExposedToReasoner(decl) && decl.showToModel !== false`, which contradicts `declaration.ts:18` and `reasoner-exposure.test.ts:8` (where `showToModel: false` still exposes attributes to the reasoner unless `exposeToReasoner: false`). Outside WS-3 owned paths — WS-7 should drop `&& decl.showToModel !== false` to match TS `ingest.ts`.
2. **Rust `fxkm` parity (flagged for WS-7):** `packages/fxkm/src/runtime/` provides virtual `sibling_of` and does not yet emit/query `child_index`, `next_sibling`, `repeating_group`, `record_member`, `record_owner`, `grid_header_cell`, `grid_cell`, `cell_header`, `grid_row_index`, or `grid_col_index`.
3. **Rule cleanup note for WS-4 / learning:** `packages/fluxiq/src/runtime/connections/learning/specialize.ts:33` still lists `"sibling_of"` in `LOW_SIGNAL_PREDICATES` (harmless; consider adding `"child_index"` / `"next_sibling"` if positional indices prove noisy as synthesized rule guards).
