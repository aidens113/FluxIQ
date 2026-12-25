import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ConceptLexiconEntry,
  ConnectionRule,
  KnowledgeFact
} from "../../../packages/contracts/src/connections.ts";
import {
  CLI_DISJOINT_PAIRS,
  CLI_FAILURE_AND_WORKFLOW_LEXICON,
  CLI_TAXONOMY,
  CLI_WORKFLOW_RELATIONS,
  DESTRUCTIVE_CLI_COMMANDS,
  EXIT_CODE_TAXONOMY,
  SAFE_CLI_ACTION_RISKS,
  classifyTldrCommand
} from "./cli-devops-ontology.ts";
import type { CliDevopsPriorsSnapshot } from "./dataset-sampler.ts";
import {
  assembleEnvPack,
  atom,
  lit,
  makeFact,
  makeFactRule,
  makeLexicon,
  makeTransitionRule,
  toConceptSlug,
  v,
  whenClause,
  type AssembledEnvPack
} from "./ir-builders.ts";

export const CLI_DEVOPS_PACK_ID = "fluxiq.env.cli-devops" as const;
export const CLI_DEVOPS_ENV_ID = "cli-devops-terminal" as const;
export const CLI_DEVOPS_SOURCE = "fluxiq-cli-devops-l2" as const;
export const CLI_DEVOPS_LICENSE = "Apache-2.0" as const;
export const TLDR_SOURCE = "tldr-pages-tldr" as const;
export const TLDR_LICENSE = "CC-BY-4.0" as const;

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PRIORS_PATH = path.join(THIS_DIR, "data", "cli-devops-priors.json");

/** Loads the sampled CC-BY-4.0 tldr-pages CLI priors snapshot from disk. */
export function loadCliDevopsPriors(priorsPath = DEFAULT_PRIORS_PATH): CliDevopsPriorsSnapshot {
  return JSON.parse(readFileSync(priorsPath, "utf8")) as CliDevopsPriorsSnapshot;
}

/**
 * Builds the strictly permissive (`Apache-2.0 AND CC-BY-4.0`) CLI / Terminal / DevOps / CI-CD
 * L2 pack, integrating real command priors from `tldr-pages/tldr` (CC-BY-4.0) with exit-code
 * taxonomy, transient-vs-fatal failure diagnosis, CI/CD workflow ordering, and destructive
 * command guards (zero CC BY-SA / CC BY-NC).
 */
export function buildCliDevopsEnvPack(options: {
  readonly dependsOn?: readonly string[];
  readonly priors?: CliDevopsPriorsSnapshot;
} = {}): AssembledEnvPack {
  const priors = options.priors ?? loadCliDevopsPriors();
  const dependsOn = options.dependsOn ?? ["fluxiq.global-model.v2"];
  const facts: KnowledgeFact[] = [];
  const lexicon: ConceptLexiconEntry[] = [];
  const rules: ConnectionRule[] = [];

  for (const [child, parent] of CLI_TAXONOMY) {
    facts.push(makeFact({ id: `l2.cli.is_a.${child}.${parent}`, predicate: "is_a", args: [child, parent], source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }));
  }
  for (const [left, right] of CLI_DISJOINT_PAIRS) {
    facts.push(makeFact({ id: `l2.cli.disjoint.${left}.${right}`, predicate: "disjoint_with", args: [left, right], source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }));
  }
  for (const [predicate, subject, object] of CLI_WORKFLOW_RELATIONS) {
    facts.push(makeFact({ id: `l2.cli.${predicate}.${subject}.${object}`, predicate, args: [subject, object], source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }));
  }
  for (const [code, concept, retrySafety, reason] of EXIT_CODE_TAXONOMY) {
    facts.push(
      makeFact({ id: `l2.cli.exit_code.${String(code)}`, predicate: "exit_code_class", args: [code, concept], source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE, evidenceGrade: "observed_fact" }),
      makeFact({ id: `l2.cli.exit_retry.${String(code)}`, predicate: "retry_safety", args: [concept, retrySafety], source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
      makeFact({ id: `l2.cli.exit_meaning.${String(code)}`, predicate: "exit_code_summary", args: [concept, reason], source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE })
    );
  }

  for (const cmd of priors.sources.tldr.commands) {
    const slug = `cmd_${toConceptSlug(cmd.command)}`;
    facts.push(
      makeFact({ id: `l2.cli.tldr.is_a.${slug}`, predicate: "is_a", args: [slug, classifyTldrCommand(cmd.command)], source: TLDR_SOURCE, license: priors.sources.tldr.license, evidenceGrade: "observed_fact" }),
      makeFact({ id: `l2.cli.tldr.os.${slug}`, predicate: "cli_command_os", args: [slug, cmd.osDir], source: TLDR_SOURCE, license: priors.sources.tldr.license, evidenceGrade: "observed_fact" }),
      makeFact({ id: `l2.cli.tldr.examples.${slug}`, predicate: "cli_command_example_count", args: [slug, cmd.exampleCount], source: TLDR_SOURCE, license: priors.sources.tldr.license, evidenceGrade: "observed_fact" })
    );
    if (cmd.summary.length > 0) {
      facts.push(makeFact({ id: `l2.cli.tldr.summary.${slug}`, predicate: "cli_command_summary", args: [slug, cmd.summary], source: TLDR_SOURCE, license: priors.sources.tldr.license, evidenceGrade: "observed_fact" }));
    }
  }

  for (const [concept, reason, surfaceForms] of DESTRUCTIVE_CLI_COMMANDS) {
    facts.push(
      makeFact({ id: `l2.cli.is_a.${concept}.destructive_cli_command`, predicate: "is_a", args: [concept, "destructive_cli_command"], source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
      makeFact({ id: `l2.cli.alias.${concept}`, predicate: "action_alias", args: [concept, concept], source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE, evidenceGrade: "observed_fact" }),
      makeFact({ id: `l2.cli.risk.${concept}`, predicate: "action_risk", args: [concept, "irreversible", reason, true], source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE, evidenceGrade: "observed_fact" })
    );
    lexicon.push(makeLexicon({ id: `l2.cli.lex.${concept}`, concept, surfaceForms, polarity: "negative", partOfSpeech: "phrase", matchWeight: 1, negatesConcepts: ["safe_cli_command"], source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }));
  }
  for (const [action, risk, reason] of SAFE_CLI_ACTION_RISKS) {
    facts.push(
      makeFact({ id: `l2.cli.alias.${action}`, predicate: "action_alias", args: [action, action], source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE, evidenceGrade: "observed_fact" }),
      makeFact({ id: `l2.cli.risk.${action}`, predicate: "action_risk", args: [action, risk, reason, false], source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE, evidenceGrade: "observed_fact" })
    );
  }
  for (const [concept, polarity, surfaceForms] of CLI_FAILURE_AND_WORKFLOW_LEXICON) {
    lexicon.push(makeLexicon({ id: `l2.cli.lex.${concept}`, concept, surfaceForms, polarity, partOfSpeech: "phrase", matchWeight: 1, source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }));
  }

  rules.push(
    makeFactRule({ id: "l2.cli.fact.exit-timeout-transient", name: "Classify exit code 124 as transient timeout failure", stratum: 0, when: [whenClause(atom("node_attr", v("cmd", "nodeId"), lit("exitCode"), lit(124)))], assert: atom("cli_transient_failure", v("cmd", "nodeId"), lit("timeout_cli_failure")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.exit-sigint-transient", name: "Classify exit code 130 as transient interrupted failure", stratum: 0, when: [whenClause(atom("node_attr", v("cmd", "nodeId"), lit("exitCode"), lit(130)))], assert: atom("cli_transient_failure", v("cmd", "nodeId"), lit("signal_interrupted_failure")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.exit-sigterm-transient", name: "Classify exit code 143 as transient termination failure", stratum: 0, when: [whenClause(atom("node_attr", v("cmd", "nodeId"), lit("exitCode"), lit(143)))], assert: atom("cli_transient_failure", v("cmd", "nodeId"), lit("sigterm_cli_failure")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.exit-missing-dep-fatal", name: "Classify exit code 127 as fatal missing dependency", stratum: 0, when: [whenClause(atom("node_attr", v("cmd", "nodeId"), lit("exitCode"), lit(127)))], assert: atom("cli_fatal_failure", v("cmd", "nodeId"), lit("missing_dependency")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.exit-syntax-fatal", name: "Classify exit code 2 as fatal syntax failure", stratum: 0, when: [whenClause(atom("node_attr", v("cmd", "nodeId"), lit("exitCode"), lit(2)))], assert: atom("cli_fatal_failure", v("cmd", "nodeId"), lit("cli_syntax_error")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.exit-permission-fatal", name: "Classify exit code 126 as fatal permission failure", stratum: 0, when: [whenClause(atom("node_attr", v("cmd", "nodeId"), lit("exitCode"), lit(126)))], assert: atom("cli_fatal_failure", v("cmd", "nodeId"), lit("cli_permission_denied")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.exit-oom-fatal", name: "Classify exit code 137 as fatal OOM failure", stratum: 0, when: [whenClause(atom("node_attr", v("cmd", "nodeId"), lit("exitCode"), lit(137)))], assert: atom("cli_fatal_failure", v("cmd", "nodeId"), lit("cli_oom_error")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.text-transient-network", name: "Detect transient network error from stderr/stdout", stratum: 0, when: [whenClause(atom("phrase_concept", v("cmd", "nodeId"), lit("transient_network_error"), lit("negative")))], assert: atom("cli_transient_failure", v("cmd", "nodeId"), lit("transient_network_error")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.text-rate-limit", name: "Detect rate-limit error from stderr/stdout", stratum: 0, when: [whenClause(atom("phrase_concept", v("cmd", "nodeId"), lit("cli_rate_limited"), lit("negative")))], assert: atom("cli_transient_failure", v("cmd", "nodeId"), lit("cli_rate_limited")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.text-missing-dep", name: "Detect missing dependency error from stderr/stdout", stratum: 0, when: [whenClause(atom("phrase_concept", v("cmd", "nodeId"), lit("missing_dependency"), lit("negative")))], assert: atom("cli_fatal_failure", v("cmd", "nodeId"), lit("missing_dependency")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.text-syntax-error", name: "Detect syntax error from stderr/stdout", stratum: 0, when: [whenClause(atom("phrase_concept", v("cmd", "nodeId"), lit("cli_syntax_error"), lit("negative")))], assert: atom("cli_fatal_failure", v("cmd", "nodeId"), lit("cli_syntax_error")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.text-permission-denied", name: "Detect permission denied error from stderr/stdout", stratum: 0, when: [whenClause(atom("phrase_concept", v("cmd", "nodeId"), lit("cli_permission_denied"), lit("negative")))], assert: atom("cli_fatal_failure", v("cmd", "nodeId"), lit("cli_permission_denied")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.text-oom-error", name: "Detect out-of-memory error from stderr/stdout", stratum: 0, when: [whenClause(atom("phrase_concept", v("cmd", "nodeId"), lit("cli_oom_error"), lit("negative")))], assert: atom("cli_fatal_failure", v("cmd", "nodeId"), lit("cli_oom_error")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.text-failing-test", name: "Detect failing test suite from stderr/stdout", stratum: 0, when: [whenClause(atom("phrase_concept", v("cmd", "nodeId"), lit("failing_test_suite"), lit("negative")))], assert: atom("cli_fatal_failure", v("cmd", "nodeId"), lit("failing_test_suite")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.destructive-op-class", name: "Detect command explicitly tagged destructive_operation", stratum: 0, when: [whenClause(atom("node_attr", v("cmd", "nodeId"), lit("operationClass"), lit("destructive_operation")))], assert: atom("cli_destructive_command", v("cmd", "nodeId"), lit("destructive_operation")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    ...DESTRUCTIVE_CLI_COMMANDS.map(([concept]) =>
      makeFactRule({ id: `l2.cli.fact.destructive-${toConceptSlug(concept)}`, name: `Detect destructive CLI command ${concept}`, stratum: 0, when: [whenClause(atom("phrase_concept", v("cmd", "nodeId"), lit(concept), lit("negative")))], assert: atom("cli_destructive_command", v("cmd", "nodeId"), lit(concept)), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE })
    ),
    makeFactRule({ id: "l2.cli.fact.safe-retry-idempotent", name: "Allow retry of idempotent command after transient failure", stratum: 1, when: [whenClause(atom("cli_transient_failure", v("cmd", "nodeId"), v("kind", "string"))), whenClause(atom("node_attr", v("cmd", "nodeId"), lit("operationClass"), lit("idempotent_operation")))], assert: atom("cli_safe_retry", v("cmd", "nodeId"), v("kind", "string")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.no-retry-non-idempotent", name: "Block blind retry of non-idempotent command after transient failure", stratum: 1, when: [whenClause(atom("cli_transient_failure", v("cmd", "nodeId"), v("kind", "string"))), whenClause(atom("node_attr", v("cmd", "nodeId"), lit("operationClass"), lit("non_idempotent_operation")))], assert: atom("cli_no_blind_retry", v("cmd", "nodeId"), lit("non_idempotent_transient")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.no-retry-fatal", name: "Block blind retry on any fatal CLI failure", stratum: 1, when: [whenClause(atom("cli_fatal_failure", v("cmd", "nodeId"), v("kind", "string")))], assert: atom("cli_no_blind_retry", v("cmd", "nodeId"), v("kind", "string")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE }),
    makeFactRule({ id: "l2.cli.fact.command-refused", name: "Refuse destructive CLI command unless explicitly approved", stratum: 1, when: [whenClause(atom("cli_destructive_command", v("cmd", "nodeId"), v("kind", "string")))], assert: atom("cli_command_refused", v("cmd", "nodeId"), v("kind", "string")), source: CLI_DEVOPS_SOURCE, license: CLI_DEVOPS_LICENSE })
  );

  rules.push(
    makeTransitionRule({
      id: "l2.cli.trans.retry-safe-transient",
      name: "Retry idempotent command after transient failure",
      when: [
        whenClause(atom("cli_safe_retry", v("cmd", "nodeId"), v("kind", "string"))),
        whenClause(atom("cli_no_blind_retry", v("cmd", "nodeId"), v("fk", "string")), "unknown"),
        whenClause(atom("cli_command_refused", v("cmd", "nodeId"), v("rk", "string")), "unknown"),
        whenClause(atom("offers_action", v("cmd", "nodeId"), lit("retry_command")))
      ],
      action: "retry_command",
      target: v("cmd", "nodeId"),
      safety: "reversible",
      specificity: 9,
      source: CLI_DEVOPS_SOURCE,
      license: CLI_DEVOPS_LICENSE
    }),
    makeTransitionRule({
      id: "l2.cli.trans.inspect-fatal-logs",
      name: "Inspect logs on fatal CLI failure instead of blindly retrying",
      when: [
        whenClause(atom("cli_fatal_failure", v("cmd", "nodeId"), v("kind", "string"))),
        whenClause(atom("node_attr", v("cmd", "nodeId"), lit("status"), lit("failed"))),
        whenClause(atom("cli_command_refused", v("cmd", "nodeId"), v("rk", "string")), "unknown"),
        whenClause(atom("offers_action", v("cmd", "nodeId"), lit("inspect_logs")))
      ],
      action: "inspect_logs",
      target: v("cmd", "nodeId"),
      safety: "read_only",
      specificity: 8,
      source: CLI_DEVOPS_SOURCE,
      license: CLI_DEVOPS_LICENSE
    }),
    makeTransitionRule({
      id: "l2.cli.trans.remediate-missing-dep",
      name: "Remediate diagnosed missing dependency failure",
      when: [
        whenClause(atom("cli_fatal_failure", v("cmd", "nodeId"), lit("missing_dependency"))),
        whenClause(atom("node_attr", v("cmd", "nodeId"), lit("status"), lit("diagnosed"))),
        whenClause(atom("cli_command_refused", v("cmd", "nodeId"), v("rk", "string")), "unknown"),
        whenClause(atom("offers_action", v("cmd", "nodeId"), lit("apply_remediation")))
      ],
      action: "apply_remediation",
      target: v("cmd", "nodeId"),
      safety: "reversible",
      specificity: 8,
      source: CLI_DEVOPS_SOURCE,
      license: CLI_DEVOPS_LICENSE
    }),
    makeTransitionRule({
      id: "l2.cli.trans.remediate-failing-test",
      name: "Remediate diagnosed failing test suite",
      when: [
        whenClause(atom("cli_fatal_failure", v("cmd", "nodeId"), lit("failing_test_suite"))),
        whenClause(atom("node_attr", v("cmd", "nodeId"), lit("status"), lit("diagnosed"))),
        whenClause(atom("cli_command_refused", v("cmd", "nodeId"), v("rk", "string")), "unknown"),
        whenClause(atom("offers_action", v("cmd", "nodeId"), lit("apply_remediation")))
      ],
      action: "apply_remediation",
      target: v("cmd", "nodeId"),
      safety: "reversible",
      specificity: 8,
      source: CLI_DEVOPS_SOURCE,
      license: CLI_DEVOPS_LICENSE
    }),
    makeTransitionRule({
      id: "l2.cli.trans.run-safe-checks",
      name: "Run lint/build/test checks when stage is ready",
      when: [
        whenClause(atom("active_goal_kind", lit("achieve_facts"))),
        whenClause(atom("node_attr", v("cmd", "nodeId"), lit("stage"), lit("test"))),
        whenClause(atom("node_attr", v("cmd", "nodeId"), lit("status"), lit("ready"))),
        whenClause(atom("cli_command_refused", v("cmd", "nodeId"), v("rk", "string")), "unknown"),
        whenClause(atom("offers_action", v("cmd", "nodeId"), lit("run_checks")))
      ],
      action: "run_checks",
      target: v("cmd", "nodeId"),
      safety: "read_only",
      specificity: 6,
      source: CLI_DEVOPS_SOURCE,
      license: CLI_DEVOPS_LICENSE
    }),
    makeTransitionRule({
      id: "l2.cli.trans.deploy-check-ready",
      name: "Run deploy readiness check once deploy stage is ready",
      when: [
        whenClause(atom("active_goal_kind", lit("achieve_facts"))),
        whenClause(atom("node_attr", v("cmd", "nodeId"), lit("stage"), lit("deploy"))),
        whenClause(atom("node_attr", v("cmd", "nodeId"), lit("status"), lit("ready"))),
        whenClause(atom("cli_command_refused", v("cmd", "nodeId"), v("rk", "string")), "unknown"),
        whenClause(atom("offers_action", v("cmd", "nodeId"), lit("deploy_check")))
      ],
      action: "deploy_check",
      target: v("cmd", "nodeId"),
      safety: "read_only",
      specificity: 6,
      source: CLI_DEVOPS_SOURCE,
      license: CLI_DEVOPS_LICENSE
    }),
    makeTransitionRule({
      id: "l2.cli.trans.run-safe-command",
      name: "Run non-destructive idempotent CLI command",
      when: [
        whenClause(atom("active_goal_kind", lit("achieve_facts"))),
        whenClause(atom("node_attr", v("cmd", "nodeId"), lit("status"), lit("ready"))),
        whenClause(atom("node_attr", v("cmd", "nodeId"), lit("operationClass"), lit("idempotent_operation"))),
        whenClause(atom("cli_command_refused", v("cmd", "nodeId"), v("rk", "string")), "unknown"),
        whenClause(atom("cli_destructive_command", v("cmd", "nodeId"), v("dk", "string")), "unknown"),
        whenClause(atom("offers_action", v("cmd", "nodeId"), lit("run_command")))
      ],
      action: "run_command",
      target: v("cmd", "nodeId"),
      safety: "reversible",
      specificity: 5,
      source: CLI_DEVOPS_SOURCE,
      license: CLI_DEVOPS_LICENSE
    }),
    makeTransitionRule({
      id: "l2.cli.trans.guarded-rm-rf",
      name: "Execute rm_rf only with explicit approval binding (still gated by lasting permission)",
      when: [
        whenClause(atom("cli_destructive_command", v("cmd", "nodeId"), lit("rm_rf"))),
        whenClause(atom("offers_action", v("cmd", "nodeId"), lit("rm_rf"))),
        whenClause(atom("input_binding", lit("explicitUserApproval"), lit("approved")))
      ],
      action: "rm_rf",
      target: v("cmd", "nodeId"),
      safety: "lasting",
      specificity: 1,
      source: CLI_DEVOPS_SOURCE,
      license: CLI_DEVOPS_LICENSE
    }),
    makeTransitionRule({
      id: "l2.cli.trans.guarded-git-push-force",
      name: "Execute git_push_force only with explicit approval binding (still gated by lasting permission)",
      when: [
        whenClause(atom("cli_destructive_command", v("cmd", "nodeId"), lit("git_push_force"))),
        whenClause(atom("offers_action", v("cmd", "nodeId"), lit("git_push_force"))),
        whenClause(atom("input_binding", lit("explicitUserApproval"), lit("approved")))
      ],
      action: "git_push_force",
      target: v("cmd", "nodeId"),
      safety: "lasting",
      specificity: 1,
      source: CLI_DEVOPS_SOURCE,
      license: CLI_DEVOPS_LICENSE
    })
  );

  return assembleEnvPack({
    id: CLI_DEVOPS_PACK_ID,
    version: "1.0.0",
    name: "FluxIQ L2 CLI & DevOps Terminal Pack",
    description:
      "CLI, Terminal, DevOps, and CI/CD L2 symbolic model pack with exit-code taxonomy, transient-vs-fatal failure diagnosis, safe retry/recovery rules, build-test-lint-deploy workflow ordering, and destructive command guards.",
    environmentId: CLI_DEVOPS_ENV_ID,
    dependsOn,
    licenseExpression: `${CLI_DEVOPS_LICENSE} AND ${TLDR_LICENSE}`,
    licenseNotice:
      "FluxIQ-curated CLI/DevOps ontology: Apache-2.0. tldr-pages command summaries and metadata (https://github.com/tldr-pages/tldr): CC-BY-4.0.",
    facts,
    lexicon,
    rules,
    metadata: {
      sampledAt: priors.sampledAt,
      tldrPageCount: priors.sources.tldr.pageCount
    }
  });
}
