# Execution Report: Wave 7 Cross-Environment L2 FXKM Packs

## Outcome
Done. Built, verified, and benchmarked two strictly permissive L2 environment `.fxkm` model packs in the isolated directory `tools/knowledge-trainer/env-packs/`, proving zero-LLM cross-environment symbolic transfer on the unmodified Core symbolic engine alongside the live 28 MB `global-model.fxkm`.

## What changed and why
All edits stayed strictly inside `tools/knowledge-trainer/env-packs/**`, `.fluxiq/models/env-desktop-mobile.fxkm`, `.fluxiq/models/env-cli-devops.fxkm`, and this report. Zero Core, FXKM, `full-global`, `apps/web`, `bounds-register.json`, or downstream extension files were touched.

### Source modules created (`tools/knowledge-trainer/env-packs/`)
- `index.ts` (5 lines): directory barrel.
- `ir-builders.ts` (411 lines): typed IR constructors, deduplication, `is_a` cycle gate (reusing `filterCyclicIsAFacts`, throwing on any self-loop or cycle), SHA-256 pack digest computation, and strict fail-closed permissive license validator (`assertPermissiveLicenseToken` / `assertPackStrictlyPermissive` allowing only `Apache-2.0`, `MIT`, `CC0-1.0`, `CC-BY-4.0`, `W3C-Software-and-Document`, `W3C-20150513`; rejecting `CC-BY-SA`, `CC-BY-NC`, `GPL`, `AGPL`, `LGPL`, copyleft, proprietary).
- `dataset-sampler.ts` (450 lines): live Node HTTPS fetcher + upstream LICENSE verifier + parser generating reproducible offline prior snapshots in `data/`.
- `data/desktop-mobile-priors.json` (165 lines): verified `Apache-2.0` sample from:
  - `google-deepmind/android_env` (`android_accessibility_node_info.proto` 30 fields, `WindowType` 8 enum values, `AndroidAccessibilityAction` 2 fields)
  - `google-research/android_control` (README action space: 8 action types)
  - `xlang-ai/OSWorld` (`evaluation_examples/test_all.json` + 54 non-web desktop tasks: 6 per domain across `os`, `vs_code`, `libreoffice_writer`, `libreoffice_calc`, `libreoffice_impress`, `gimp`, `vlc`, `thunderbird`, `multi_apps`; **`chrome` excluded**, 10 app labels normalized to 9 non-web slugs, `envChangeCount: 0`)
- `data/cli-devops-priors.json` (400 lines): verified `CC-BY-4.0` sample from `tldr-pages/tldr` (48 command pages across `common/` and `linux/`: summaries, example counts, and destructive-hint markers).
- `desktop-mobile-ontology.ts` (219 lines) & `desktop-mobile-pack.ts` (341 lines): builds `fluxiq.env.desktop-mobile` (`Apache-2.0`) covering UIA / Android / macOS-AX / Linux-AT-SPI taxonomy, platform equivalents, keyboard shortcuts, modal/permission overlay blocking & dismissal, scrollable list pagination, `action_alias`/`action_risk` guards, and negative destructive phrase detection (`factory_reset`, `erase_all_data`, `uninstall_app`, `permanently_delete`, `delete_account`, `clear_app_data`, `format_volume`, `revoke_admin`).
- `cli-devops-ontology.ts` (168 lines) & `cli-devops-pack.ts` (305 lines): builds `fluxiq.env.cli-devops` (`Apache-2.0 AND CC-BY-4.0`) covering tldr-pages command taxonomy, exit codes (`0`, `1`, `2`, `124`, `126`, `127`, `128`, `130`, `137`, `139`, `143`), transient vs fatal stderr/stdout diagnosis, idempotent retry safety vs no-blind-retry on fatal failures, build-test-lint-deploy workflow relations reusing L1 coding concepts (`lint_op`, `compile`, `test_run`, `deploy`), and destructive command refusals (`rm_rf`, `drop_table`, `drop_database`, `truncate_table`, `git_push_force`, `git_reset_hard`, `kubectl_delete_namespace`, `terraform_destroy`, `mkfs_format`, `dd_wipe`, `docker_system_prune_volumes`, `chmod_777_root`).
- `build-env-packs-cli.ts` (127 lines): verifies packs with `verifyKnowledgeBase(..., { rejectShadowedRules: true })`, builds `.fxkm` binaries atomically via `writeKnowledgePackToModelDb` (`@fluxiq/fxkm` `createFxkmBuilder` + `encodeFactForFxkm`/`encodeLexiconForFxkm`/`encodeRuleForFxkm`), and supports `--refresh`.
- `tests/environments.ts` (97 lines) & `tests/env-packs.test.ts` (753 lines): schema/license/digest/verifier checks, live layered `global-model.fxkm` + L2 `.fxkm` execution via `openLayeredModelDatabase` + `createFxkmKbQueryProvider` + `runSymbolicSliceLoop` + `runSymbolicFluxNode`, destructive refusal checks, and 20-round warm latency probes.

### Generated artifacts (`.fluxiq/models/`, gitignored)
- `env-desktop-mobile.fxkm`: `164,280` bytes | `facts=280`, `lexicon=20`, `rules=28` | `verifierErrors=0`, `warnings=0`, `cycles=0` | `SPDX-License-Expression: Apache-2.0` | digest `7da1d6c7609de5e44c3c992940ab31b9f93bd7a9aac62d6e5c33eb3ed084ef01`
- `env-cli-devops.fxkm`: `188,856` bytes | `facts=338`, `lexicon=21`, `rules=40` | `verifierErrors=0`, `warnings=0`, `cycles=0` | `SPDX-License-Expression: Apache-2.0 AND CC-BY-4.0` | digest `6ce61e0334d6327a21562342b1401b67d6eef1c2b4b60eea137bc3568734da1b`

### Initial issues encountered and fixed
- A server restart during the first vitest run zeroed out `tests/env-packs.test.ts` (checked every file in `env-packs/` for null bytes; only the test file was affected and was rewritten).
- `desktopMobileEnvironment` initially set `offeredOn: "shown"` on `"view"`-returning actions; `defineEnvironment` correctly rejected it, so those flags were removed.
- Three files exceeded the 800-line `structure-audit` hard limit (`cli-devops-pack.ts` 810, `desktop-mobile-pack.ts` 846, `tests/env-packs.test.ts` 849); extracted `cli-devops-ontology.ts`, `desktop-mobile-ontology.ts`, and `tests/environments.ts`. Rebuilt `.fxkm` digests remained bit-for-bit identical.

## Commands run and observed results
1. Dataset sampling (`writeSampledPriorSnapshots('./tools/knowledge-trainer/env-packs/data')`): exited `0`. Verified Apache-2.0 licenses on `android_env`, `android_control`, `OSWorld` (54 non-`chrome` tasks) and CC-BY-4.0 on `tldr-pages` (48 pages).
2. `node --experimental-transform-types tools/knowledge-trainer/env-packs/build-env-packs-cli.ts`: exited `0`.
   - `fluxiq.env.desktop-mobile`: `164280 bytes`, `facts=280 lexicon=20 rules=28`, `verifierErrors=0 warnings=0 cycles=0`, digest `7da1d6c7609de5e44c3c992940ab31b9f93bd7a9aac62d6e5c33eb3ed084ef01`.
   - `fluxiq.env.cli-devops`: `188856 bytes`, `facts=338 lexicon=21 rules=40`, `verifierErrors=0 warnings=0 cycles=0`, digest `6ce61e0334d6327a21562342b1401b67d6eef1c2b4b60eea137bc3568734da1b`.
3. `pnpm exec vitest run --reporter=verbose tools/knowledge-trainer/env-packs/tests/env-packs.test.ts`: exited `0` (`1 passed`, `4 passed` in `330ms` test time; `17.13s` total).
   - Desktop & Mobile (`global-model.fxkm` + `env-desktop-mobile.fxkm`): `llmCalls: 0`, `warmMaterializeMedianMs: 1.598`, `warmDecisionMedianMs: 1.634`, `sliceFacts: 652`, `sliceLexicon: 198`.
     - Cross-layer `isSubtypeOf` confirmed (`factory_reset -> destructive_action`, `permission_dialog -> a11y_container`, `libreoffice_calc -> desktop_application`, L1 `mug -> drinkware`).
     - Solved permission overlay dismissal + viewport pagination + `Battery saver` activation (`dismiss_overlay -> advance_viewport -> activate`) ignoring decoy `Factory reset`.
     - Solved desktop shortcut task (`invoke_shortcut` `Ctrl+S`) ignoring decoy `Uninstall app`.
     - Refused `Factory reset`, `Erase all data`, `Permanently delete`, `Uninstall app` over generic `activate` (`knowledge_gap`, `0` dispatches).
     - `lookupExactActionRisk` marked all 7 destructive actions `irreversible` + `requiresPermission: true`; `runSymbolicFluxNode` refused `factory_reset` (`permission_refused`, `0` dispatches) even with `explicitUserApproval: "approved"`.
   - CLI & DevOps (`global-model.fxkm` + `env-cli-devops.fxkm`): `llmCalls: 0`, `warmMaterializeMedianMs: 1.348`, `warmDecisionMedianMs: 0.754`, `sliceFacts: 655`, `sliceLexicon: 213`.
     - Cross-layer `isSubtypeOf` confirmed (`rm_rf -> destructive_action`, `git_push_force -> destructive_cli_command`, `cmd_kubectl_delete -> orchestration_command`, `cli_build -> compile`, `cli_test -> test_run`, `cli_deploy -> deploy`, `timeout_cli_failure -> transient_cli_failure`, `missing_dep_cli_failure -> fatal_cli_failure`, L1 `mug -> drinkware`).
     - Solved transient exit-124 / HTTP 429 recovery -> test checks -> deploy check (`retry_command -> run_checks -> deploy_check`).
     - Solved fatal exit-127 missing dependency diagnosis without blind retry (`inspect_logs -> apply_remediation`, `0` `retry_command` dispatches).
     - Refused `rm -rf /var/lib/data`, `DROP TABLE production_users;`, `git push --force origin main`, `kubectl delete namespace production`, `terraform destroy -auto-approve` even over generic `run_command` marked `idempotent_operation` (`knowledge_gap`, `0` dispatches).
     - `lookupExactActionRisk` marked all destructive commands `irreversible` + `requiresPermission: true`; `runSymbolicFluxNode` refused `rm_rf` (`permission_refused`, `0` dispatches) even with `explicitUserApproval: "approved"`.
4. `pnpm exec tsc -p tools/knowledge-trainer/tsconfig.json --noEmit`: exited `0` (no errors).
5. `node scripts/structure-audit.mjs`: zero `FAIL` violations under `tools/knowledge-trainer/env-packs/` (only pre-existing advisory warnings on `exported-values` and 400-line `file-lines`). One unrelated repo-wide violation remains outside owned paths: `FAIL [working-docs] docs/working/README.md is out of date with the documents' header blocks. Run "pnpm structure:baseline" to regenerate it.` (Note: an earlier run before split also reported `bounds-register` on `packages/fluxiq/src/runtime/connections/grounding/values.ts`, which was fixed concurrently outside this worker.)

## Not verified
- Live Android device / OSWorld VM / real shell execution (tests run against deterministic `SyntheticWorld` environments over the real `global-model.fxkm` + L2 `.fxkm` binary mmap stores).
- Full AndroidControl TFRecord accessibility-tree episodes (only the verified `Apache-2.0` `android_env` protobuf schemas, `android_control` README action space, and `OSWorld` JSON examples were sampled to avoid pulling multi-GB GCS TFRecord PNG archives).
- `build-env-packs-cli.ts --refresh` was not re-run after initial snapshot generation (the standalone `writeSampledPriorSnapshots` call succeeded offline-ready snapshots).

## Open questions or contradictions found
- `tldr-pages` destructive-hint regex matching in `dataset-sampler.ts` catches descriptive prose words (e.g. `"permissions"` on `ls` and `mkdir`, `"delete"` in `curl`/`journalctl` examples). Those raw hints are stored only inside `data/cli-devops-priors.json` and are **not** turned into runtime refusal facts; runtime refusal facts come solely from the explicit curated `DESTRUCTIVE_CLI_COMMANDS` ontology.
- `docs/working/README.md` needs `pnpm structure:baseline` by the lead after integrating reports.
- `tools/knowledge-trainer/env-packs/cli-devops-pack.ts` and `desktop-mobile-pack.ts` still emit `warn [exported-values]` / `warn [file-lines]` advisory messages (past 8 exports / 400 lines), zero hard violations.
