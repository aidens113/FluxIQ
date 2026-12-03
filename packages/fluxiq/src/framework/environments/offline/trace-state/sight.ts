import { environmentNodeParamSites, type EnvironmentAction, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayTraceStateSight } from "../../../../client-gateway/index.ts";
import { environmentViewNodes, prepareEnvironmentNodeIdentity, type EnvironmentNodeRules, type PreparedEnvironmentNodeIdentity } from "../../../../runtime/environment-nodes/index.ts";
import { environmentViewDigest } from "../../views/index.ts";

/** One target of a call as it was sent: where its parameters name it, the client's ref, and the node of the view that has that ref. */
export type EnvironmentSightTarget = { path: string; ref: string; node: EnvironmentNode | undefined };

/**
 * One view a client showed, as the state engine's sights hold it: its digest, and its nodes by
 * ref and as identity compares them, each read when first asked for and kept as long as the view.
 */
export class EnvironmentSight {
  readonly digest: string;
  private listed: readonly EnvironmentNode[] | undefined;
  private refs: ReadonlyMap<string, EnvironmentNode> | undefined;
  private identities: readonly PreparedEnvironmentNodeIdentity[] | undefined;

  constructor(readonly view: EnvironmentView) {
    this.digest = environmentViewDigest(view);
  }

  /** The view a sight of the state engine holds, when it is an environment's. */
  static of(sight: ClientGatewayTraceStateSight | null | undefined): EnvironmentSight | null {
    return sight?.state instanceof EnvironmentSight ? sight.state : null;
  }

  /** A sent call's targets, as the view it was sent on holds them. */
  static targets(action: EnvironmentAction, params: Readonly<Record<string, unknown>>, sight: EnvironmentSight | null): EnvironmentSightTarget[] {
    return environmentNodeParamSites(action, params).flatMap(({ path, value }) => (typeof value === "string" ? [{ path, ref: value, node: sight?.byRef(value) }] : []));
  }

  /** Every node of the view, each parent before its children. */
  get nodes(): readonly EnvironmentNode[] {
    return (this.listed ??= environmentViewNodes(this.view));
  }

  byRef(ref: string): EnvironmentNode | undefined {
    this.refs ??= new Map(this.nodes.map((node) => [node.ref, node]));
    return this.refs.get(ref);
  }

  /** The nodes as identity compares them, in the same order. */
  prepared(rules: EnvironmentNodeRules): readonly PreparedEnvironmentNodeIdentity[] {
    return (this.identities ??= this.nodes.map((node) => prepareEnvironmentNodeIdentity(rules, node)));
  }
}
