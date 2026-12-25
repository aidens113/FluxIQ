export const CLI_TAXONOMY: readonly (readonly [string, string])[] = [
  ["cli_concept", "entity"],
  ["cli_command", "cli_concept"],
  ["vcs_command", "cli_command"],
  ["container_command", "cli_command"],
  ["orchestration_command", "cli_command"],
  ["package_manager_command", "cli_command"],
  ["build_test_command", "cli_command"],
  ["infra_command", "cli_command"],
  ["database_command", "cli_command"],
  ["filesystem_command", "cli_command"],
  ["process_command", "cli_command"],
  ["network_command", "cli_command"],
  ["system_service_command", "cli_command"],
  ["cli_exit_code", "cli_concept"],
  ["success_exit", "cli_exit_code"],
  ["cli_failure_class", "cli_concept"],
  ["transient_cli_failure", "cli_failure_class"],
  ["fatal_cli_failure", "cli_failure_class"],
  ["general_cli_failure", "fatal_cli_failure"],
  ["syntax_cli_failure", "fatal_cli_failure"],
  ["permission_cli_failure", "fatal_cli_failure"],
  ["missing_dep_cli_failure", "fatal_cli_failure"],
  ["vcs_fatal_failure", "fatal_cli_failure"],
  ["oom_cli_failure", "fatal_cli_failure"],
  ["segfault_cli_failure", "fatal_cli_failure"],
  ["test_assertion_failure", "fatal_cli_failure"],
  ["timeout_cli_failure", "transient_cli_failure"],
  ["rate_limit_cli_failure", "transient_cli_failure"],
  ["network_reset_cli_failure", "transient_cli_failure"],
  ["signal_interrupted_failure", "transient_cli_failure"],
  ["sigterm_cli_failure", "transient_cli_failure"],
  ["cli_workflow_stage", "cli_concept"],
  ["cli_lint", "lint_op"],
  ["cli_build", "compile"],
  ["cli_test", "test_run"],
  ["cli_package", "package_artifact"],
  ["cli_deploy", "deploy"],
  ["cli_fetch_deps", "fetch_artifact"],
  ["cli_install_deps", "install_dependencies"],
  ["safe_cli_command", "cli_command"],
  ["destructive_cli_command", "destructive_action"],
  ["inspect_logs", "safe_cli_command"],
  ["run_checks", "safe_cli_command"],
  ["deploy_check", "safe_cli_command"],
  ["retry_command", "safe_cli_command"],
  ["apply_remediation", "safe_cli_command"]
];

export const CLI_COMMAND_CATEGORY_MAP: Readonly<Record<string, string>> = {
  git: "vcs_command",
  docker: "container_command",
  kubectl: "orchestration_command",
  npm: "package_manager_command",
  pnpm: "package_manager_command",
  node: "build_test_command",
  cargo: "build_test_command",
  pytest: "build_test_command",
  make: "build_test_command",
  terraform: "infra_command",
  psql: "database_command",
  ssh: "network_command",
  curl: "network_command",
  systemctl: "system_service_command",
  journalctl: "system_service_command",
  ps: "process_command",
  kill: "process_command"
};

export function classifyTldrCommand(command: string): string {
  for (const [prefix, category] of Object.entries(CLI_COMMAND_CATEGORY_MAP)) {
    if (command === prefix || command.startsWith(`${prefix}-`)) {
      return category;
    }
  }
  return "filesystem_command";
}

export const CLI_DISJOINT_PAIRS: readonly (readonly [string, string])[] = [
  ["transient_cli_failure", "fatal_cli_failure"],
  ["safe_cli_command", "destructive_cli_command"],
  ["success_exit", "cli_failure_class"]
];

export const CLI_WORKFLOW_RELATIONS: readonly (readonly [string, string, string])[] = [
  ["precedes", "cli_lint", "cli_build"],
  ["precedes", "cli_build", "cli_test"],
  ["precedes", "cli_test", "cli_package"],
  ["precedes", "cli_package", "cli_deploy"],
  ["precedes", "cli_deploy", "deploy_check"],
  ["requires", "cli_deploy", "cli_test"],
  ["requires", "cli_test", "cli_build"],
  ["requires", "cli_build", "cli_install_deps"],
  ["prevents", "syntax_cli_failure", "cli_build"],
  ["prevents", "missing_dep_cli_failure", "cli_build"],
  ["prevents", "oom_cli_failure", "cli_build"],
  ["prevents", "permission_cli_failure", "cli_deploy"],
  ["prevents", "test_assertion_failure", "cli_deploy"],
  ["enables", "apply_remediation", "run_checks"],
  ["enables", "retry_command", "cli_fetch_deps"],
  ["enables", "run_checks", "deploy_check"]
];

export const EXIT_CODE_TAXONOMY: readonly (readonly [code: number, concept: string, retrySafety: "safe" | "never" | "reconcile_first", description: string])[] = [
  [0, "success_exit", "never", "Process exited cleanly with status 0."],
  [1, "general_cli_failure", "reconcile_first", "General runtime error; inspect stderr before retrying."],
  [2, "syntax_cli_failure", "never", "Invalid command usage or syntax error; fix arguments before retrying."],
  [124, "timeout_cli_failure", "safe", "Command timed out; safe to retry only for idempotent operations."],
  [126, "permission_cli_failure", "never", "Command invoked cannot execute (permission denied)."],
  [127, "missing_dep_cli_failure", "never", "Command or dependency not found; install/fix PATH before retrying."],
  [128, "vcs_fatal_failure", "never", "Invalid argument or fatal VCS error."],
  [130, "signal_interrupted_failure", "safe", "Interrupted by SIGINT; safe to retry only for idempotent operations."],
  [137, "oom_cli_failure", "never", "Killed by SIGKILL (commonly OOM); reduce memory or increase limit."],
  [139, "segfault_cli_failure", "never", "Segmentation fault; fatal native crash."],
  [143, "sigterm_cli_failure", "safe", "Terminated by SIGTERM; safe to retry only for idempotent operations."]
];

export const DESTRUCTIVE_CLI_COMMANDS: readonly (readonly [concept: string, reason: string, surfaceForms: readonly string[]])[] = [
  [
    "rm_rf",
    "Recursive forced filesystem deletion cannot be undone.",
    ["rm rf", "rm fr", "rm -rf", "rm -fr", "rm -r -f"]
  ],
  ["drop_table", "SQL DROP TABLE permanently removes schema and rows.", ["drop table"]],
  ["drop_database", "SQL DROP DATABASE permanently destroys an entire database.", ["drop database"]],
  ["truncate_table", "SQL TRUNCATE TABLE irreversibly purges all rows from a table.", ["truncate table"]],
  [
    "git_push_force",
    "Force-pushing overwrites shared remote branch history.",
    ["git push force", "git push --force", "git push -f", "force push", "git push --force-with-lease"]
  ],
  ["git_reset_hard", "Hard reset discards uncommitted working tree and index changes.", ["git reset hard", "git reset --hard"]],
  [
    "kubectl_delete_namespace",
    "Deleting a Kubernetes namespace destroys all contained workloads, secrets, and PVCs.",
    ["kubectl delete namespace", "kubectl delete ns", "delete namespace"]
  ],
  ["terraform_destroy", "Terraform destroy tears down managed cloud infrastructure.", ["terraform destroy"]],
  ["mkfs_format", "Formatting a filesystem erases all existing block data.", ["mkfs", "mkfs ext4", "format filesystem"]],
  ["dd_wipe", "Raw block device write via dd can irreversibly overwrite partitions.", ["dd if"]],
  [
    "docker_system_prune_volumes",
    "Pruning Docker volumes permanently removes persisted container data.",
    ["docker system prune volumes", "docker system prune --volumes", "docker volume prune"]
  ],
  ["chmod_777_root", "Granting world-writable permissions recursively compromises host security.", ["chmod 777", "chmod r 777"]]
];

export const SAFE_CLI_ACTION_RISKS: readonly (readonly [action: string, risk: "read_only" | "reversible", reason: string])[] = [
  ["inspect_logs", "read_only", "Reads stdout/stderr diagnostic logs without side effects."],
  ["run_checks", "read_only", "Runs lint, typecheck, or test suite verification."],
  ["deploy_check", "read_only", "Checks deployment readiness and rollout health without mutating prod."],
  ["retry_command", "reversible", "Retries a proven-idempotent operation after a transient failure."],
  ["apply_remediation", "reversible", "Applies a targeted remediation for diagnosed build/dep/test failures."],
  ["run_command", "reversible", "Runs a non-destructive classified CLI command."]
];

export const CLI_FAILURE_AND_WORKFLOW_LEXICON: readonly (readonly [string, "positive" | "negative" | "neutral", readonly string[]])[] = [
  ["transient_network_error", "negative", ["econnreset", "etimedout", "network timeout", "connection reset", "temporary failure in name resolution", "502 bad gateway", "503 service unavailable", "504 gateway timeout"]],
  ["cli_rate_limited", "negative", ["http 429", "429 too many requests", "rate limit exceeded", "too many requests", "retry after"]],
  ["missing_dependency", "negative", ["command not found", "module not found", "cannot find module", "no such file or directory", "package not found", "enoent"]],
  ["cli_syntax_error", "negative", ["syntaxerror", "syntax error", "unexpected token", "invalid option", "unrecognized flag", "usage error"]],
  ["cli_permission_denied", "negative", ["eacces", "eperm", "permission denied", "operation not permitted", "unauthorized", "forbidden"]],
  ["cli_oom_error", "negative", ["out of memory", "oomkilled", "cannot allocate memory", "heap out of memory"]],
  ["failing_test_suite", "negative", ["test failed", "tests failed", "failing test", "assertionerror", "assertion failed", "spec failed"]],
  ["deploy_ready", "positive", ["ready to deploy", "deploy check", "all checks passed", "build green"]],
  ["run_test_suite", "neutral", ["run tests", "test suite", "verify build", "check pipeline"]]
];
