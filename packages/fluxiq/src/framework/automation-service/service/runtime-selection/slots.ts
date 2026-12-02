// The environment a service is bound to -- its evidence binding, host boundary, native nodes and IO
// registry -- and "the call's runtime" (t1114 interface I-3). A call that brings a selected runtime view
// (`AutomationStudioAnswerFirstCallerOptions.runtime`, from the runtime-bundle registry's `forRuntime`)
// runs inside it: every read of a slot made for that call, however deep and however late in the call,
// answers from the view, and the service's bound slots are not read at all. Its domain is the view's.
// A call that brings none reads the bound slots exactly as the service always has.
//
// The scope is the call's async context, so two calls with different runtimes in one process never see
// each other's, and a call made inside a selected call (a re-author, a trial run) stays in it unless it
// selects its own. Binding a slot is never scoped: a bind inside a call still binds the service.
//
// The view is read once, when the call starts, so the registry's own checks run once per call rather than
// on every slot read, and its evidence binding is held to the same check the service holds a bound one to
// (`automationStudioLlmEvidenceRuntimeBindingChecked`). A view may bring no IO registry of its own: the
// process's one registry is keyed by domain, so the call uses it under the view's domain.

import { AsyncLocalStorage } from "node:async_hooks";
import type { AutomationStudioRuntimeIo, AutomationStudioRuntimeView } from "../../../../runtime/automation-runtimes/index.ts";
import { automationStudioLlmEvidenceRuntimeBindingChecked, type AutomationStudioLlmEvidenceRuntimeBinding } from "../../../../runtime/llm/index.ts";
import type { AutomationStudioHostRuntimeBoundary, AutomationStudioNativeNodeRuntime } from "../../../../runtime/native-nodes/index.ts";

type CallRuntime = Readonly<{
  evidence: AutomationStudioLlmEvidenceRuntimeBinding | undefined;
  host: AutomationStudioHostRuntimeBoundary | undefined;
  nodes: AutomationStudioNativeNodeRuntime | undefined;
  io: AutomationStudioRuntimeIo | undefined;
  domainId: string | null;
}>;

export class AutomationStudioServiceRuntimeSlots {
  readonly #call = new AsyncLocalStorage<CallRuntime>();
  /** A view's evidence binding as checked, once per binding, so a binding keeps one identity across calls. */
  readonly #checked = new WeakMap<AutomationStudioLlmEvidenceRuntimeBinding, AutomationStudioLlmEvidenceRuntimeBinding>();
  #evidence: AutomationStudioLlmEvidenceRuntimeBinding | undefined;
  #host: AutomationStudioHostRuntimeBoundary | undefined;
  #nodes: AutomationStudioNativeNodeRuntime | undefined;
  #io: AutomationStudioRuntimeIo | undefined;

  get evidence(): AutomationStudioLlmEvidenceRuntimeBinding | undefined {
    const call = this.#call.getStore();
    return call ? call.evidence : this.#evidence;
  }
  /** Binds the service's own; the caller checks it first (`automationStudioLlmEvidenceRuntimeBindingChecked`). */
  set evidence(binding: AutomationStudioLlmEvidenceRuntimeBinding | undefined) { this.#evidence = binding; }

  get host(): AutomationStudioHostRuntimeBoundary | undefined {
    const call = this.#call.getStore();
    return call ? call.host : this.#host;
  }
  set host(boundary: AutomationStudioHostRuntimeBoundary | undefined) { this.#host = boundary; }

  get nodes(): AutomationStudioNativeNodeRuntime | undefined {
    const call = this.#call.getStore();
    return call ? call.nodes : this.#nodes;
  }
  set nodes(runtime: AutomationStudioNativeNodeRuntime | undefined) { this.#nodes = runtime; }

  get io(): AutomationStudioRuntimeIo | undefined {
    const call = this.#call.getStore();
    return call ? call.io : this.#io;
  }
  set io(io: AutomationStudioRuntimeIo | undefined) { this.#io = io; }

  /** The call's domain: a selected view's; otherwise the bound IO's, and `undefined` with none bound, as the service always read it. */
  get domainId(): string | null | undefined {
    const call = this.#call.getStore();
    return call ? call.domainId : this.#io?.domainId;
  }

  /**
   * Runs `body` as one call. Options that name a `runtime` run it inside that view, and `body` gets them
   * without it, since nothing past here reads a runtime from the options (`../answer-first/caller/options.ts`
   * refuses a field it does not know). Options without one, or none, reach `body` as the very object given.
   */
  within<Options extends { runtime?: AutomationStudioRuntimeView | undefined }, Result>(options: Options | undefined, body: (options: Omit<Options, "runtime"> | undefined) => Result): Result {
    if (options === undefined || !Object.hasOwn(options, "runtime")) return body(options);
    const { runtime, ...rest } = options;
    if (runtime === undefined) return body(rest);
    return this.#call.run(this.#selected(runtime), () => body(rest));
  }

  #selected(view: AutomationStudioRuntimeView): CallRuntime {
    const { evidence, host, nodes, domainId } = view;
    const registry = view.io?.io ?? this.#io?.io;
    return Object.freeze({
      evidence: evidence === undefined ? undefined : this.#checkedOf(evidence),
      host, nodes, domainId,
      io: registry === undefined ? undefined : Object.freeze({ io: registry, domainId })
    });
  }

  #checkedOf(binding: AutomationStudioLlmEvidenceRuntimeBinding): AutomationStudioLlmEvidenceRuntimeBinding {
    const known = this.#checked.get(binding);
    if (known) return known;
    const checked = automationStudioLlmEvidenceRuntimeBindingChecked(binding);
    this.#checked.set(binding, checked);
    return checked;
  }
}
