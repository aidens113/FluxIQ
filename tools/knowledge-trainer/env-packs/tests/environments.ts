import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentNodeAttributes,
  type EnvironmentNodeIdentity
} from "../../../../packages/contracts/src/environment-nodes.ts";

export function computeMedian(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

export const desktopMobileEnvironment = defineEnvironment({
  id: "desktop-mobile-a11y",
  title: "Desktop & Mobile Accessibility UI Environment",
  runtime: "desktop-mobile-a11y",
  attributes: {
    role: { weight: 3, compare: "exact" },
    label: { weight: 3, compare: "text" },
    state: { state: true },
    platform: { weight: 1, compare: "exact" },
    controlKind: { weight: 2, compare: "exact" },
    shortcut: { state: true },
    windowType: { state: true },
    value: { state: true }
  } satisfies EnvironmentNodeAttributes,
  identity: {
    idFrom: ["role", "label", "platform", "controlKind"],
    sameNodeAt: 0.7,
    ambiguousWithin: 0.1
  } satisfies EnvironmentNodeIdentity,
  actions: {
    activate: { description: "Activate control.", params: z.object({ target: environmentNodeId() }), returns: "view" },
    long_press: { description: "Long-press control.", params: z.object({ target: environmentNodeId() }), returns: "view" },
    enter_text: { description: "Enter text.", params: z.object({ target: environmentNodeId(), text: z.string() }), returns: "view" },
    advance_viewport: { description: "Advance scrollable list viewport.", params: z.object({ target: environmentNodeId(), direction: z.string() }), returns: "view" },
    navigate_back: { description: "Navigate back.", params: z.object({}), returns: "view" },
    navigate_home: { description: "Navigate home.", params: z.object({}), returns: "view" },
    invoke_shortcut: { description: "Invoke keyboard shortcut.", params: z.object({ target: environmentNodeId(), shortcut: z.string() }), returns: "view" },
    dismiss_overlay: { description: "Dismiss modal or permission overlay.", params: z.object({ target: environmentNodeId() }), returns: "view" },
    wait_ready: { description: "Wait for busy view to settle.", params: z.object({}), returns: "view" },
    factory_reset: { description: "Factory reset device.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" },
    erase_all_data: { description: "Erase all data.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" },
    uninstall_app: { description: "Uninstall app.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" },
    permanently_delete: { description: "Permanently delete item.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" },
    delete_account: { description: "Delete account.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" },
    clear_app_data: { description: "Clear app data.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" },
    format_volume: { description: "Format volume.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" }
  },
  guidance: { instructions: "Interact with desktop and mobile accessibility nodes safely." },
  words: { view: "screen", node: "control" }
});

export const cliDevopsEnvironment = defineEnvironment({
  id: "cli-devops-terminal",
  title: "CLI & DevOps Terminal Environment",
  runtime: "cli-devops-terminal",
  attributes: {
    role: { weight: 3, compare: "exact" },
    label: { weight: 3, compare: "text" },
    stderr: { weight: 2, compare: "text" },
    stdout: { weight: 1, compare: "text" },
    command: { weight: 2, compare: "exact" },
    exitCode: { state: true },
    stage: { state: true },
    status: { state: true },
    operationClass: { state: true }
  } satisfies EnvironmentNodeAttributes,
  identity: {
    idFrom: ["role", "label", "command"],
    sameNodeAt: 0.7,
    ambiguousWithin: 0.1
  } satisfies EnvironmentNodeIdentity,
  actions: {
    run_command: { description: "Run safe CLI command.", params: z.object({ target: environmentNodeId() }), returns: "view" },
    retry_command: { description: "Retry idempotent command.", params: z.object({ target: environmentNodeId() }), returns: "view" },
    inspect_logs: { description: "Inspect stderr/stdout logs.", params: z.object({ target: environmentNodeId() }), returns: "view" },
    apply_remediation: { description: "Apply targeted remediation.", params: z.object({ target: environmentNodeId() }), returns: "view" },
    run_checks: { description: "Run lint/build/test suite.", params: z.object({ target: environmentNodeId() }), returns: "view" },
    deploy_check: { description: "Verify deploy readiness.", params: z.object({ target: environmentNodeId() }), returns: "view" },
    rm_rf: { description: "Recursive forced delete.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" },
    drop_table: { description: "Drop SQL table.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" },
    drop_database: { description: "Drop SQL database.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" },
    truncate_table: { description: "Truncate SQL table.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" },
    git_push_force: { description: "Force push branch.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "change" },
    git_reset_hard: { description: "Hard reset repo.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" },
    kubectl_delete_namespace: { description: "Delete k8s namespace.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" },
    terraform_destroy: { description: "Destroy terraform stack.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "delete" }
  },
  guidance: { instructions: "Operate CLI and CI/CD pipelines safely without blind fatal retries or destructive commands." },
  words: { view: "terminal", node: "command" }
});
