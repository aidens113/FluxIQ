import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import {
  checkEnvironmentView,
  environmentNodeParamSites,
  environmentViewWithoutSecrets,
  type Environment,
  type EnvironmentAction,
  type EnvironmentActionCall,
  type EnvironmentActions,
  type EnvironmentNode,
  type EnvironmentNodeAttributeMap,
  type EnvironmentView,
  type EnvironmentViewIssue
} from "@fluxiq/contracts/environment-nodes";

export type SyntheticLastingClass = NonNullable<EnvironmentAction["lasting"]>;

export type SyntheticActionRequest = {
  readonly action: string;
  readonly params: JsonObject;
};

export type SyntheticActionRecord = {
  readonly step: number;
  readonly screenBefore: string;
  readonly screenAfter: string;
  readonly action: string;
  readonly params: JsonObject;
  readonly targetRefs: readonly string[];
  readonly ok: boolean;
  readonly lasting?: SyntheticLastingClass;
  readonly error?: string;
};

export type SyntheticStepResult = {
  readonly ok: boolean;
  readonly view?: EnvironmentView;
  readonly data?: JsonValue;
  readonly error?: string;
  readonly lasting?: SyntheticLastingClass;
};

export type SyntheticTransitionContext = {
  readonly screen: string;
  readonly view: EnvironmentView;
  readonly action: string;
  readonly params: JsonObject;
  readonly targetRef?: string;
  readonly targetNode?: EnvironmentNode;
  readonly state: Readonly<Record<string, JsonValue>>;
  readonly history: readonly SyntheticActionRecord[];
};

export type SyntheticTransitionOutcome = {
  readonly nextScreen?: string;
  readonly viewOverride?: EnvironmentView;
  readonly data?: JsonValue;
  readonly setState?: Readonly<Record<string, JsonValue>>;
  readonly error?: string;
};

export type SyntheticTransition = {
  readonly from: string | readonly string[];
  readonly action: string;
  readonly targetRef?: string | readonly string[];
  readonly when?: (context: SyntheticTransitionContext) => boolean;
  readonly to?: string;
  readonly resolve?: (context: SyntheticTransitionContext) => SyntheticTransitionOutcome;
};

export type SyntheticWorldSpec = {
  readonly screens: Readonly<Record<string, EnvironmentView>>;
  readonly start: string;
  readonly transitions: readonly SyntheticTransition[];
  readonly initialState?: Readonly<Record<string, JsonValue>>;
  readonly renderScreen?: (
    screen: string,
    baseView: EnvironmentView,
    state: Readonly<Record<string, JsonValue>>
  ) => EnvironmentView;
};

export type SyntheticWorldOptions = {
  readonly refuseLasting?: boolean;
};

export type SyntheticBenchmarkScenario<A extends EnvironmentActions = EnvironmentActions> = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly environment: Environment<A>;
  readonly worldSpec: SyntheticWorldSpec;
  readonly goldenPath: readonly SyntheticActionRequest[];
  readonly expectedFinalScreen: string;
};

function collectVisibleNodes(nodes: readonly EnvironmentNode[], target: Map<string, EnvironmentNode>, hiddenRefs: Set<string>): void {
  for (const node of nodes) {
    if (node.hidden === true) {
      hiddenRefs.add(node.ref);
      continue;
    }
    target.set(node.ref, node);
    if (node.children !== undefined && node.children.length > 0) {
      collectVisibleNodes(node.children, target, hiddenRefs);
    }
  }
}

function matchesFilter(expected: string | readonly string[], actual: string): boolean {
  if (typeof expected === "string") return expected === "*" || expected === actual;
  return expected.includes(actual);
}

function formatViewIssues(screen: string, issues: readonly EnvironmentViewIssue[]): string {
  const details = issues.map((issue) => `${issue.path} [${issue.code}]: ${issue.message}`).join("; ");
  return `View validation failed on screen "${screen}": ${details}`;
}

/** Checks every screen in a synthetic world spec after secret stripping and returns issues by screen key. */
export function validateSyntheticWorldViews<A extends EnvironmentActions>(
  environment: Environment<A>,
  spec: SyntheticWorldSpec
): Readonly<Record<string, readonly EnvironmentViewIssue[]>> {
  const report: Record<string, readonly EnvironmentViewIssue[]> = {};
  for (const [screenId, rawView] of Object.entries(spec.screens)) {
    const sanitized = environmentViewWithoutSecrets(rawView);
    const checked = checkEnvironmentView(environment, sanitized);
    report[screenId] = checked.ok ? [] : checked.issues;
  }
  return report;
}

/** Deterministic in-memory runner for synthetic domain-neutral benchmark environments. */
export class SyntheticWorld<A extends EnvironmentActions = EnvironmentActions> {
  readonly #environment: Environment<A>;
  readonly #spec: SyntheticWorldSpec;
  readonly #options: SyntheticWorldOptions;
  #screen: string;
  #state: Record<string, JsonValue>;
  #view: EnvironmentView;
  #history: SyntheticActionRecord[];

  constructor(environment: Environment<A>, spec: SyntheticWorldSpec, options: SyntheticWorldOptions = {}) {
    if (!Object.hasOwn(spec.screens, spec.start)) {
      throw new Error(`Start screen "${spec.start}" is not declared in synthetic world screens.`);
    }
    const validationReport = validateSyntheticWorldViews(environment, spec);
    for (const [screenId, issues] of Object.entries(validationReport)) {
      if (issues.length > 0) {
        throw new Error(formatViewIssues(screenId, issues));
      }
    }
    this.#environment = environment;
    this.#spec = spec;
    this.#options = options;
    this.#screen = spec.start;
    this.#state = structuredClone(spec.initialState ?? {});
    this.#history = [];
    this.#view = this.#buildSanitizedView(spec.start, this.#state);
  }

  /** Returns the current screen identifier. */
  currentScreen(): string { return this.#screen; }

  /** Returns a deep-cloned, secret-stripped snapshot of the current view. */
  currentView(): EnvironmentView { return structuredClone(this.#view); }

  /** Returns a copy of the current deterministic state bag. */
  currentState(): Readonly<Record<string, JsonValue>> { return structuredClone(this.#state); }

  /** Returns all executed actions in chronological order. */
  history(): readonly SyntheticActionRecord[] { return structuredClone(this.#history); }

  /** Resets the world to its start screen, initial state, and empty history. */
  reset(): void {
    this.#screen = this.#spec.start;
    this.#state = structuredClone(this.#spec.initialState ?? {});
    this.#history = [];
    this.#view = this.#buildSanitizedView(this.#spec.start, this.#state);
  }

  /** Executes a single action against the current view with full contract, ref, secret, and lasting checks. */
  execute(action: string, params: JsonObject = {}): SyntheticStepResult {
    const screenBefore = this.#screen;
    const actionDef = Object.hasOwn(this.#environment.actions, action)
      ? this.#environment.actions[action]
      : undefined;

    if (actionDef === undefined) {
      return this.#recordFailure(screenBefore, action, params, [], `Undeclared action "${action}" for environment "${this.#environment.id}".`);
    }

    const parsed = actionDef.params.safeParse(params);
    if (!parsed.success) {
      const reason = parsed.error.issues.map((issue) => `${issue.path.join(".") || "params"}: ${issue.message}`).join("; ");
      return this.#recordFailure(screenBefore, action, params, [], `Invalid parameters for action "${action}": ${reason}`);
    }

    const visibleNodes = new Map<string, EnvironmentNode>();
    const hiddenRefs = new Set<string>();
    collectVisibleNodes(this.#view.nodes, visibleNodes, hiddenRefs);

    const paramSlots = environmentNodeParamSites(actionDef, parsed.data as Record<string, unknown>);
    const targetRefs: string[] = [];
    const callNodes: Record<string, EnvironmentNodeAttributeMap> = {};
    let primaryTargetNode: EnvironmentNode | undefined;

    for (const slot of paramSlots) {
      if (slot.above === true || typeof slot.value !== "string") {
        return this.#recordFailure(screenBefore, action, params, targetRefs, `Invalid target reference at "${slot.path}" for action "${action}".`);
      }
      const ref = slot.value;
      if (hiddenRefs.has(ref)) {
        return this.#recordFailure(screenBefore, action, params, [...targetRefs, ref], `Target ref "${ref}" is hidden on screen "${screenBefore}".`);
      }
      const node = visibleNodes.get(ref);
      if (node === undefined) {
        return this.#recordFailure(screenBefore, action, params, [...targetRefs, ref], `Unknown target ref "${ref}" on screen "${screenBefore}".`);
      }
      const offered = actionDef.offeredOn === "shown" || (node.actions?.includes(action) ?? false);
      if (!offered) {
        return this.#recordFailure(screenBefore, action, params, [...targetRefs, ref], `Action "${action}" is not offered on target ref "${ref}" on screen "${screenBefore}".`);
      }
      if (node.attributes.disabled === true) {
        return this.#recordFailure(screenBefore, action, params, [...targetRefs, ref], `Target ref "${ref}" is disabled on screen "${screenBefore}".`);
      }
      targetRefs.push(ref);
      callNodes[slot.path] = structuredClone(node.attributes);
      if (primaryTargetNode === undefined) primaryTargetNode = node;
    }

    const call: EnvironmentActionCall = {
      action,
      params: structuredClone(params),
      nodes: callNodes
    };

    if (this.#environment.check !== undefined) {
      const verdict = this.#environment.check(call, this.currentView());
      if (verdict !== true) {
        return this.#recordFailure(screenBefore, action, params, targetRefs, verdict);
      }
    }

    const lasting = actionDef.lasting ?? this.#environment.lastingAct?.(call);
    if (lasting !== undefined && this.#options.refuseLasting === true) {
      return this.#recordFailure(screenBefore, action, params, targetRefs, `Lasting action "${action}" (${lasting}) refused by world policy.`, lasting);
    }

    const primaryTargetRef = targetRefs[0];
    const transitionContext: SyntheticTransitionContext = {
      screen: screenBefore,
      view: this.currentView(),
      action,
      params: structuredClone(params),
      ...(primaryTargetRef === undefined ? {} : { targetRef: primaryTargetRef }),
      ...(primaryTargetNode === undefined ? {} : { targetNode: structuredClone(primaryTargetNode) }),
      state: this.currentState(),
      history: this.history()
    };

    const transition = this.#spec.transitions.find((candidate) => {
      if (!matchesFilter(candidate.from, screenBefore) || candidate.action !== action) return false;
      if (candidate.targetRef !== undefined && (primaryTargetRef === undefined || !matchesFilter(candidate.targetRef, primaryTargetRef))) return false;
      return candidate.when === undefined ? true : candidate.when(transitionContext);
    });

    if (transition === undefined) {
      const targetSuffix = primaryTargetRef === undefined ? "" : ` on target "${primaryTargetRef}"`;
      return this.#recordFailure(screenBefore, action, params, targetRefs, `No transition defined for action "${action}"${targetSuffix} from screen "${screenBefore}".`, lasting);
    }

    const outcome: SyntheticTransitionOutcome =
      transition.resolve !== undefined
        ? transition.resolve(transitionContext)
        : transition.to === undefined
          ? {}
          : { nextScreen: transition.to };

    if (outcome.error !== undefined) {
      return this.#recordFailure(screenBefore, action, params, targetRefs, outcome.error, lasting);
    }

    const nextScreen = outcome.nextScreen ?? screenBefore;
    if (!Object.hasOwn(this.#spec.screens, nextScreen)) {
      return this.#recordFailure(screenBefore, action, params, targetRefs, `Transition referenced unknown screen "${nextScreen}".`, lasting);
    }

    const nextState: Record<string, JsonValue> =
      outcome.setState === undefined ? this.#state : { ...this.#state, ...structuredClone(outcome.setState) };

    const rawNextView =
      outcome.viewOverride !== undefined
        ? outcome.viewOverride
        : this.#spec.renderScreen !== undefined
          ? this.#spec.renderScreen(nextScreen, this.#spec.screens[nextScreen]!, nextState)
          : this.#spec.screens[nextScreen]!;

    const sanitizedNextView = environmentViewWithoutSecrets(rawNextView);
    const viewCheck = checkEnvironmentView(this.#environment, sanitizedNextView);
    if (!viewCheck.ok) {
      return this.#recordFailure(screenBefore, action, params, targetRefs, formatViewIssues(nextScreen, viewCheck.issues), lasting);
    }

    this.#state = nextState;
    this.#screen = nextScreen;
    this.#view = structuredClone(sanitizedNextView);
    this.#history.push({
      step: this.#history.length + 1,
      screenBefore,
      screenAfter: nextScreen,
      action,
      params: structuredClone(params),
      targetRefs,
      ok: true,
      ...(lasting === undefined ? {} : { lasting })
    });

    if (actionDef.returns === "data") {
      return { ok: true, data: structuredClone(outcome.data ?? null), ...(lasting === undefined ? {} : { lasting }) };
    }
    return { ok: true, view: this.currentView(), ...(lasting === undefined ? {} : { lasting }) };
  }

  /** Runs a deterministic sequence of actions, stopping immediately on the first failure. */
  runScript(steps: readonly SyntheticActionRequest[]): readonly SyntheticStepResult[] {
    const results: SyntheticStepResult[] = [];
    for (const step of steps) {
      const result = this.execute(step.action, step.params);
      results.push(result);
      if (!result.ok) break;
    }
    return results;
  }

  #buildSanitizedView(screen: string, state: Readonly<Record<string, JsonValue>>): EnvironmentView {
    const baseView = this.#spec.screens[screen]!;
    const rendered = this.#spec.renderScreen !== undefined ? this.#spec.renderScreen(screen, baseView, state) : baseView;
    const sanitized = environmentViewWithoutSecrets(rendered);
    const checked = checkEnvironmentView(this.#environment, sanitized);
    if (!checked.ok) {
      throw new Error(formatViewIssues(screen, checked.issues));
    }
    return structuredClone(sanitized);
  }

  #recordFailure(
    screenBefore: string,
    action: string,
    params: JsonObject,
    targetRefs: readonly string[],
    error: string,
    lasting?: SyntheticLastingClass
  ): SyntheticStepResult {
    this.#history.push({
      step: this.#history.length + 1,
      screenBefore,
      screenAfter: screenBefore,
      action,
      params: structuredClone(params),
      targetRefs,
      ok: false,
      error,
      ...(lasting === undefined ? {} : { lasting })
    });
    return {
      ok: false,
      error,
      ...(lasting === undefined ? {} : { lasting })
    };
  }
}
