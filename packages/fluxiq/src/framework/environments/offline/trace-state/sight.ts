import { environmentNodeParamSites, type EnvironmentAction, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayTraceStateSight } from "../../../../client-gateway/index.ts";
import { environmentViewNodes, matchPreparedEnvironmentNode, preparedIdentityKey, prepareEnvironmentNodeIdentity, type EnvironmentNodeRules, type PreparedEnvironmentNodeIdentity } from "../../../../runtime/environment-nodes/index.ts";
import { environmentViewDigest } from "../../views/index.ts";
import { environmentNodeRead } from "./node-read.ts";

/** One target of a call as it was sent: where its parameters name it, the client's ref, and the node of the view that has that ref. */
export type EnvironmentSightTarget = { path: string; ref: string; node: EnvironmentNode | undefined };

/**
 * One view a client showed, as the state engine's sights hold it: its digest, and its nodes by
 * ref, as identity compares them and as they were found for others, each read when first asked
 * for and kept as long as the view.
 */
export class EnvironmentSight {
  readonly digest: string;
  private listed: readonly EnvironmentNode[] | undefined;
  private read: readonly string[] | undefined;
  private refs: ReadonlyMap<string, EnvironmentNode> | undefined;
  private identities: readonly PreparedEnvironmentNodeIdentity[] | undefined;
  private identityOf: ReadonlyMap<EnvironmentNode, PreparedEnvironmentNodeIdentity> | undefined;
  private firstByIdentity: ReadonlyMap<string, number> | undefined;
  private readonly foundFor = new Map<string, EnvironmentNode | undefined>();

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

  /** How each node reads by its own attributes, in the same order. */
  get reads(): readonly string[] {
    return (this.read ??= this.nodes.map(environmentNodeRead));
  }

  byRef(ref: string): EnvironmentNode | undefined {
    this.refs ??= new Map(this.nodes.map((node) => [node.ref, node]));
    return this.refs.get(ref);
  }

  /** One of its own nodes as identity compares it. */
  identity(rules: EnvironmentNodeRules, node: EnvironmentNode): PreparedEnvironmentNodeIdentity {
    const identities = this.prepared(rules);
    this.identityOf ??= new Map(this.nodes.map((own, index) => [own, identities[index]!]));
    return this.identityOf.get(node) ?? prepareEnvironmentNodeIdentity(rules, node);
  }

  /** The first node that reads exactly as `identity` to the rules. */
  twinOf(rules: EnvironmentNodeRules, identity: PreparedEnvironmentNodeIdentity): EnvironmentNode | undefined {
    if (this.firstByIdentity === undefined) {
      const first = new Map<string, number>();
      for (const [index, own] of this.prepared(rules).entries()) {
        const key = preparedIdentityKey(own);
        if (!first.has(key)) first.set(key, index);
      }
      this.firstByIdentity = first;
    }
    const at = this.firstByIdentity.get(preparedIdentityKey(identity));
    return at === undefined ? undefined : this.nodes[at];
  }

  /** The node the identity engine finds here for one that reads as `identity`: searched for once. */
  found(rules: EnvironmentNodeRules, identity: PreparedEnvironmentNodeIdentity): EnvironmentNode | undefined {
    const key = preparedIdentityKey(identity);
    if (this.foundFor.has(key)) return this.foundFor.get(key);
    const match = matchPreparedEnvironmentNode(rules, identity, this.prepared(rules));
    const node = match.status === "matched" ? this.nodes[match.index] : undefined;
    this.foundFor.set(key, node);
    return node;
  }

  /** The nodes as identity compares them, in the same order. */
  private prepared(rules: EnvironmentNodeRules): readonly PreparedEnvironmentNodeIdentity[] {
    return (this.identities ??= this.nodes.map((node) => prepareEnvironmentNodeIdentity(rules, node)));
  }
}
