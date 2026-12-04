import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/** A view of `levels` nodes, each the only child of the one before it; `of` says what each is, from the outermost. */
export function deepEnvironmentView(levels: number, of: (level: number) => Omit<EnvironmentNode, "children">): EnvironmentView {
  let node: EnvironmentNode = of(levels - 1);
  for (let level = levels - 2; level >= 0; level -= 1) node = { ...of(level), children: [node] };
  return { settled: true, nodes: [node] };
}
