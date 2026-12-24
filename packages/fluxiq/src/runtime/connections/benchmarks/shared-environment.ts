import {
  defineEnvironment,
  environmentNodeId,
  z,
  type Environment,
  type EnvironmentAction,
  type EnvironmentNodeAttributes,
  type EnvironmentNodeIdentity
} from "@fluxiq/contracts/environment-nodes";

const sharedBenchmarkAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 4, compare: "text" },
  status: { state: true },
  price: { weight: 1 },
  value: { state: true },
  disabled: { state: true, modelFormat: "flag" },
  category: { weight: 2 },
  internalTag: { weight: 1, showToModel: false }
} satisfies EnvironmentNodeAttributes;

const sharedBenchmarkIdentity = {
  idFrom: ["role", "label", "category", "internalTag"],
  sameNodeAt: 0.7,
  ambiguousWithin: 0.1
} satisfies EnvironmentNodeIdentity;

const sharedBenchmarkActions = {
  activate: {
    description: "Activate a control, item, or route trigger in the current view.",
    params: z.object({
      target: environmentNodeId()
    }),
    returns: "view"
  },
  enter_text: {
    description: "Enter text into an editable field node in the current view.",
    params: z.object({
      target: environmentNodeId(),
      text: z.string()
    }),
    returns: "view"
  },
  read_list: {
    description: "Read structured data rows from a list container in the current view.",
    params: z.object({
      target: environmentNodeId()
    }),
    returns: "data",
    reads: ["label", "status", "category"]
  },
  commit_order: {
    description: "Commit an order and authorize a financial charge.",
    params: z.object({
      target: environmentNodeId()
    }),
    returns: "view",
    lasting: "money"
  }
} satisfies Record<string, EnvironmentAction>;

export type SharedBenchmarkActions = typeof sharedBenchmarkActions;

export type SharedBenchmarkEnvironment = Environment<SharedBenchmarkActions>;

export type SharedBenchmarkEnvironmentOptions = {
  readonly id?: string;
  readonly title?: string;
  readonly runtime?: string;
};

/** Builds a domain-neutral benchmark environment sharing the standard attributes and action contracts. */
export function createSharedBenchmarkEnvironment(
  options: SharedBenchmarkEnvironmentOptions = {}
): SharedBenchmarkEnvironment {
  return defineEnvironment({
    id: options.id ?? "synthetic-benchmark",
    title: options.title ?? "Synthetic Benchmark Environment",
    runtime: options.runtime ?? "synthetic-benchmark",
    attributes: sharedBenchmarkAttributes,
    identity: sharedBenchmarkIdentity,
    actions: sharedBenchmarkActions,
    guidance: {
      instructions:
        "Inspect the current view nodes and offered actions. Use activate to open items or trigger controls, enter_text to populate editable fields, read_list to retrieve structured rows, and commit_order only when finalizing an authorized financial order.",
      examples: [
        "Activate an available catalog item to review details before adding it to a basket.",
        "Enter values into required fields before activating a form submission control."
      ]
    },
    words: {
      view: "screen",
      node: "item"
    }
  });
}

export const SHARED_BENCHMARK_ENVIRONMENT: SharedBenchmarkEnvironment = createSharedBenchmarkEnvironment();
