import {
  computeKnowledgePackDigest,
  conceptLexiconEntrySchema,
  connectionRuleSchema,
  knowledgeFactSchema,
  knowledgePackSchema
} from "../../packages/contracts/src/connections.ts";
import type {
  ConceptLexiconEntry,
  ConnectionRule,
  GoalSpec,
  KnowledgeFact,
  KnowledgePack,
  KnowledgePackDigestInput
} from "../../packages/contracts/src/connections.ts";
import type { JsonValue } from "../../packages/contracts/src/index.ts";
import type { Environment } from "../../packages/contracts/src/environment-nodes.ts";
import { verifyKnowledgeBase } from "../../packages/fluxiq/src/runtime/connections/index.ts";
import type {
  KnowledgeVerificationIssue,
  KnowledgeVerificationResult,
  ObservedTransitionSample
} from "../../packages/fluxiq/src/runtime/connections/index.ts";

/** Labeled training example supplied to an external offline teacher. */
export type OfflineTrainingExample = {
  readonly id: string;
  readonly description: string;
  readonly goal?: GoalSpec;
  readonly inputs?: Readonly<Record<string, JsonValue>>;
  readonly expectedOutcome?: string;
  readonly context?: Readonly<Record<string, string>>;
};

/** Unvalidated candidate items returned by an external offline teacher. */
export type OfflineTeacherProposal = {
  readonly facts?: readonly unknown[];
  readonly lexicon?: readonly unknown[];
  readonly rules?: readonly unknown[];
  readonly notes?: string;
};

/** Context passed into the injected offline teacher callback. */
export type OfflineTeacherContext = {
  readonly basePacks: readonly KnowledgePack[];
  readonly targetPack: KnowledgePackDigestInput;
  readonly environment?: Environment;
  readonly examples: readonly OfflineTrainingExample[];
  readonly traces: readonly ObservedTransitionSample[];
};

/** Injected teacher proposal function invoked strictly offline outside Core. */
export type OfflineTeacherPort = (
  context: OfflineTeacherContext
) => OfflineTeacherProposal | Promise<OfflineTeacherProposal>;

/** Machine-readable rejection reason recorded by `runOfflineKnowledgeTrainer`. */
export type OfflineTrainerRejectionReason =
  | "schema_invalid"
  | "duplicate_id"
  | "static_verifier_error";

/** Explicit rejection audit record for any dropped fact, lexicon entry, or rule. */
export type OfflineTrainerRejectedItem = {
  readonly kind: "fact" | "lexicon" | "rule";
  readonly id?: string;
  readonly reason: OfflineTrainerRejectionReason;
  readonly message: string;
  readonly issues?: readonly KnowledgeVerificationIssue[];
};

/** Accepted items merged into the trained KnowledgePack. */
export type OfflineTrainerAcceptedSummary = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly rules: readonly ConnectionRule[];
};

/** Inputs accepted by `runOfflineKnowledgeTrainer`. */
export type RunOfflineKnowledgeTrainerInput = {
  readonly basePacks: readonly KnowledgePack[];
  readonly targetPack: KnowledgePack | KnowledgePackDigestInput;
  readonly environment?: Environment;
  readonly examples?: readonly OfflineTrainingExample[];
  readonly traces?: readonly ObservedTransitionSample[];
  readonly teacher: OfflineTeacherPort;
  readonly rejectShadowedRules?: boolean;
};

/** Audited output produced by `runOfflineKnowledgeTrainer`. */
export type RunOfflineKnowledgeTrainerResult = {
  readonly pack: KnowledgePack;
  readonly accepted: OfflineTrainerAcceptedSummary;
  readonly rejected: readonly OfflineTrainerRejectedItem[];
  readonly verification: KnowledgeVerificationResult;
};

function extractCandidateId(item: unknown): string | undefined {
  if (typeof item === "object" && item !== null && "id" in item) {
    const rawId = (item as { readonly id?: unknown }).id;
    if (typeof rawId === "string" && rawId.trim().length > 0) {
      return rawId;
    }
  }
  return undefined;
}

function stripDigest(
  pack: KnowledgePack | KnowledgePackDigestInput
): KnowledgePackDigestInput {
  if ("digest" in pack) {
    const { digest: _unused, ...rest } = pack;
    return rest;
  }
  return pack;
}

function buildPackPayload(
  targetBase: KnowledgePackDigestInput,
  facts: readonly KnowledgeFact[],
  lexicon: readonly ConceptLexiconEntry[],
  rules: readonly ConnectionRule[]
): KnowledgePackDigestInput {
  return {
    ...targetBase,
    facts: [...targetBase.facts, ...facts],
    lexicon: [...targetBase.lexicon, ...lexicon],
    rules: [...targetBase.rules, ...rules]
  };
}

function stampPack(payload: KnowledgePackDigestInput): KnowledgePack {
  return knowledgePackSchema.parse({
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  });
}

function filterRulesWithStaticVerifier(params: {
  readonly basePacks: readonly KnowledgePack[];
  readonly targetBase: KnowledgePackDigestInput;
  readonly acceptedFacts: readonly KnowledgeFact[];
  readonly acceptedLexicon: readonly ConceptLexiconEntry[];
  readonly candidateRules: readonly ConnectionRule[];
  readonly environment: Environment | undefined;
  readonly rejectShadowedRules: boolean;
  readonly rejected: OfflineTrainerRejectedItem[];
}): {
  readonly keptRules: readonly ConnectionRule[];
  readonly verification: KnowledgeVerificationResult;
} {
  const {
    basePacks,
    targetBase,
    acceptedFacts,
    acceptedLexicon,
    candidateRules,
    environment,
    rejectShadowedRules,
    rejected
  } = params;
  const verifierOptions = rejectShadowedRules ? { rejectShadowedRules: true } : undefined;

  let remainingRules = [...candidateRules];
  const candidateRuleIds = new Set(candidateRules.map((rule) => rule.id));

  // Pass 1: Run Core's real Static Knowledge Verifier on the full candidate set and drop
  // any proposed rule implicated in an error (including multi-rule cycles & conflicts).
  while (remainingRules.length > 0) {
    const candidatePack = stampPack(
      buildPackPayload(targetBase, acceptedFacts, acceptedLexicon, remainingRules)
    );
    const verification = verifyKnowledgeBase(
      [...basePacks, candidatePack],
      environment,
      verifierOptions
    );
    if (verification.ok) {
      return { keptRules: remainingRules, verification };
    }

    const errors = verification.issues.filter((issue) => issue.severity === "error");
    const implicatedIssuesByRuleId = new Map<string, KnowledgeVerificationIssue[]>();

    for (const issue of errors) {
      if (issue.ruleId !== undefined && candidateRuleIds.has(issue.ruleId)) {
        const list = implicatedIssuesByRuleId.get(issue.ruleId) ?? [];
        list.push(issue);
        implicatedIssuesByRuleId.set(issue.ruleId, list);
      }
      if (issue.relatedRuleId !== undefined && candidateRuleIds.has(issue.relatedRuleId)) {
        const list = implicatedIssuesByRuleId.get(issue.relatedRuleId) ?? [];
        list.push(issue);
        implicatedIssuesByRuleId.set(issue.relatedRuleId, list);
      }
    }

    if (implicatedIssuesByRuleId.size === 0) {
      break;
    }

    const nextRemaining: ConnectionRule[] = [];
    for (const rule of remainingRules) {
      const ruleIssues = implicatedIssuesByRuleId.get(rule.id);
      if (ruleIssues !== undefined && ruleIssues.length > 0) {
        rejected.push({
          kind: "rule",
          id: rule.id,
          reason: "static_verifier_error",
          message: ruleIssues.map((entry) => `${entry.code}: ${entry.message}`).join(" | "),
          issues: ruleIssues
        });
        candidateRuleIds.delete(rule.id);
      } else {
        nextRemaining.push(rule);
      }
    }
    remainingRules = nextRemaining;
  }

  // Pass 2: Fallback incremental check if any verifier issue had no direct ruleId binding.
  const finalKept: ConnectionRule[] = [];
  for (const rule of remainingRules) {
    const probePack = stampPack(
      buildPackPayload(targetBase, acceptedFacts, acceptedLexicon, [...finalKept, rule])
    );
    const probeVerification = verifyKnowledgeBase(
      [...basePacks, probePack],
      environment,
      verifierOptions
    );
    if (probeVerification.ok) {
      finalKept.push(rule);
    } else {
      const errors = probeVerification.issues.filter((issue) => issue.severity === "error");
      rejected.push({
        kind: "rule",
        id: rule.id,
        reason: "static_verifier_error",
        message: errors.map((entry) => `${entry.code}: ${entry.message}`).join(" | "),
        issues: errors
      });
    }
  }

  const finalPack = stampPack(
    buildPackPayload(targetBase, acceptedFacts, acceptedLexicon, finalKept)
  );
  const finalVerification = verifyKnowledgeBase(
    [...basePacks, finalPack],
    environment,
    verifierOptions
  );
  return { keptRules: finalKept, verification: finalVerification };
}

/**
 * Runs the external offline knowledge trainer:
 * 1. Invokes the injected teacher proposal callback with base packs, target pack, examples, and traces.
 * 2. Validates every proposed fact, lexicon entry, and rule with `@fluxiq/contracts/connections` schemas.
 * 3. Runs Core's real `verifyKnowledgeBase([...basePacks, candidatePack], environment)` Static Knowledge Verifier
 *    and drops any rule causing Static Verifier errors with explicit rejection audit records.
 * 4. Stamps the canonical SHA-256 `digest` via `computeKnowledgePackDigest`.
 */
export async function runOfflineKnowledgeTrainer(
  input: RunOfflineKnowledgeTrainerInput
): Promise<RunOfflineKnowledgeTrainerResult> {
  const targetBase = stripDigest(input.targetPack);
  const examples = input.examples ?? [];
  const traces = input.traces ?? [];

  const proposal = await input.teacher({
    basePacks: input.basePacks,
    targetPack: targetBase,
    ...(input.environment !== undefined ? { environment: input.environment } : {}),
    examples,
    traces
  });

  const rejected: OfflineTrainerRejectedItem[] = [];
  const acceptedFacts: KnowledgeFact[] = [];
  const acceptedLexicon: ConceptLexiconEntry[] = [];
  const schemaValidRules: ConnectionRule[] = [];

  const seenFactIds = new Set<string>(targetBase.facts.map((fact) => fact.id));
  const seenLexiconIds = new Set<string>(targetBase.lexicon.map((entry) => entry.id));
  const seenRuleIds = new Set<string>(targetBase.rules.map((rule) => rule.id));

  for (const rawFact of proposal.facts ?? []) {
    const parsed = knowledgeFactSchema.safeParse(rawFact);
    if (!parsed.success) {
      const id = extractCandidateId(rawFact);
      rejected.push({
        kind: "fact",
        ...(id !== undefined ? { id } : {}),
        reason: "schema_invalid",
        message: parsed.error.issues
          .map((issue) => `${issue.path.join(".") || "fact"}: ${issue.message}`)
          .join("; ")
      });
      continue;
    }
    if (seenFactIds.has(parsed.data.id)) {
      rejected.push({
        kind: "fact",
        id: parsed.data.id,
        reason: "duplicate_id",
        message: `Duplicate fact id "${parsed.data.id}" already present in target pack.`
      });
      continue;
    }
    seenFactIds.add(parsed.data.id);
    acceptedFacts.push(parsed.data);
  }

  for (const rawLexicon of proposal.lexicon ?? []) {
    const parsed = conceptLexiconEntrySchema.safeParse(rawLexicon);
    if (!parsed.success) {
      const id = extractCandidateId(rawLexicon);
      rejected.push({
        kind: "lexicon",
        ...(id !== undefined ? { id } : {}),
        reason: "schema_invalid",
        message: parsed.error.issues
          .map((issue) => `${issue.path.join(".") || "lexicon"}: ${issue.message}`)
          .join("; ")
      });
      continue;
    }
    if (seenLexiconIds.has(parsed.data.id)) {
      rejected.push({
        kind: "lexicon",
        id: parsed.data.id,
        reason: "duplicate_id",
        message: `Duplicate lexicon id "${parsed.data.id}" already present in target pack.`
      });
      continue;
    }
    seenLexiconIds.add(parsed.data.id);
    acceptedLexicon.push(parsed.data);
  }

  for (const rawRule of proposal.rules ?? []) {
    const parsed = connectionRuleSchema.safeParse(rawRule);
    if (!parsed.success) {
      const id = extractCandidateId(rawRule);
      rejected.push({
        kind: "rule",
        ...(id !== undefined ? { id } : {}),
        reason: "schema_invalid",
        message: parsed.error.issues
          .map((issue) => `${issue.path.join(".") || "rule"}: ${issue.message}`)
          .join("; ")
      });
      continue;
    }
    if (seenRuleIds.has(parsed.data.id)) {
      rejected.push({
        kind: "rule",
        id: parsed.data.id,
        reason: "duplicate_id",
        message: `Duplicate rule id "${parsed.data.id}" already present in target pack.`
      });
      continue;
    }
    seenRuleIds.add(parsed.data.id);
    schemaValidRules.push(parsed.data);
  }

  const { keptRules, verification } = filterRulesWithStaticVerifier({
    basePacks: input.basePacks,
    targetBase,
    acceptedFacts,
    acceptedLexicon,
    candidateRules: schemaValidRules,
    environment: input.environment,
    rejectShadowedRules: input.rejectShadowedRules === true,
    rejected
  });

  const finalPack = stampPack(
    buildPackPayload(targetBase, acceptedFacts, acceptedLexicon, keptRules)
  );

  return {
    pack: finalPack,
    accepted: {
      facts: acceptedFacts,
      lexicon: acceptedLexicon,
      rules: keptRules
    },
    rejected,
    verification
  };
}
