import {
  conceptLexiconEntrySchema,
  connectionRuleSchema,
  knowledgeFactSchema,
  type ConceptLexiconEntry,
  type ConnectionRule,
  type KnowledgeFact,
  type KnowledgePack
} from "@fluxiq/contracts/connections";
import type { ZodError } from "zod";
import { defineKnowledgePack } from "./define-pack.ts";
import { diffKnowledgePacks } from "./diff-packs.ts";
import type {
  KnowledgeFineTuneInput,
  KnowledgeFineTuneRejectedItem,
  KnowledgeFineTuneResult,
  KnowledgePackDraft,
  KnowledgePackVerificationIssue,
  KnowledgeTeacherRequest
} from "./types.ts";

const ORDER_BEFORE = -1;
const ORDER_AFTER = 1;
const ORDER_EQUAL = 0;

type ValidatedProposedRule = {
  readonly index: number;
  readonly rule: ConnectionRule;
  readonly raw: unknown;
};

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return ORDER_BEFORE;
  if (left > right) return ORDER_AFTER;
  return ORDER_EQUAL;
}

function extractRawId(raw: unknown): string | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const candidate = (raw as Record<string, unknown>).id;
  return typeof candidate === "string" && candidate.length > 0 ? candidate : undefined;
}

function formatSchemaError(error: ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    })
    .join("; ");
}

function sortById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => compareCodeUnits(left.id, right.id));
}

function mergeById<T extends { readonly id: string }>(
  baseItems: readonly T[],
  proposedItems: readonly T[]
): T[] {
  const merged = new Map<string, T>();
  for (const item of baseItems) {
    merged.set(item.id, item);
  }
  for (const item of proposedItems) {
    merged.set(item.id, item);
  }
  return sortById([...merged.values()]);
}

function deduplicateById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of items) {
    byId.set(item.id, item);
  }
  return sortById([...byId.values()]);
}

function buildCandidatePack(
  basePack: KnowledgePack,
  nextVersion: string,
  environmentId: string | undefined,
  createdAtMs: number | undefined,
  facts: readonly KnowledgeFact[],
  lexicon: readonly ConceptLexiconEntry[],
  rules: readonly ConnectionRule[]
): KnowledgePack {
  const draft: KnowledgePackDraft = {
    schemaVersion: basePack.schemaVersion,
    id: basePack.id,
    version: nextVersion,
    name: basePack.name,
    ...(basePack.description !== undefined ? { description: basePack.description } : {}),
    layer: basePack.layer,
    ...(environmentId !== undefined ? { environmentId } : {}),
    ...(basePack.license !== undefined ? { license: basePack.license } : {}),
    ...(createdAtMs !== undefined ? { createdAtMs } : {}),
    ...(basePack.dependsOn !== undefined ? { dependsOn: [...basePack.dependsOn] } : {}),
    facts: mergeById(basePack.facts, facts),
    lexicon: mergeById(basePack.lexicon, lexicon),
    rules: mergeById(basePack.rules, rules),
    ...(basePack.metadata !== undefined ? { metadata: basePack.metadata } : {})
  };
  return defineKnowledgePack(draft);
}

function findOffendingProposedRuleIssues(
  issues: readonly KnowledgePackVerificationIssue[],
  activeProposedRulesById: ReadonlyMap<string, ValidatedProposedRule>
): Map<string, KnowledgePackVerificationIssue[]> {
  const offending = new Map<string, KnowledgePackVerificationIssue[]>();

  for (const issue of issues) {
    if (issue.severity !== "error") {
      continue;
    }

    let targetRuleId: string | undefined;
    if (issue.ruleId !== undefined && activeProposedRulesById.has(issue.ruleId)) {
      targetRuleId = issue.ruleId;
    } else if (
      issue.relatedRuleId !== undefined &&
      activeProposedRulesById.has(issue.relatedRuleId)
    ) {
      targetRuleId = issue.relatedRuleId;
    }

    if (targetRuleId === undefined) {
      continue;
    }

    const existing = offending.get(targetRuleId);
    if (existing !== undefined) {
      existing.push(issue);
    } else {
      offending.set(targetRuleId, [issue]);
    }
  }

  return offending;
}

/**
 * Fine-tunes a base `KnowledgePack` using an injected teacher port and optional
 * verifier (such as Core's Static Knowledge Verifier and Offline State Engine).
 *
 * Malformed teacher proposals are isolated into `rejected` rather than crashing.
 * If verification flags error issues on specific proposed rules, only those offending
 * rules are dropped into `rejected` and the candidate pack is re-verified until clean
 * or no further offending proposed rules remain.
 */
export async function fineTuneKnowledgePack(
  input: KnowledgeFineTuneInput
): Promise<KnowledgeFineTuneResult> {
  if (input.nextVersion.trim().length === 0) {
    throw new RangeError("knowledge.fine_tune_empty_next_version");
  }

  const normalizedBasePack = defineKnowledgePack(input.basePack);
  const examples = input.examples ?? [];
  const traces = input.traces ?? [];
  const environmentId = input.environmentId ?? normalizedBasePack.environmentId;
  const createdAtMs = input.createdAtMs ?? normalizedBasePack.createdAtMs;

  const teacherRequest: KnowledgeTeacherRequest =
    environmentId !== undefined
      ? { basePack: normalizedBasePack, examples, traces, environmentId }
      : { basePack: normalizedBasePack, examples, traces };

  const proposal = await input.teacher.propose(teacherRequest);

  const rejected: KnowledgeFineTuneRejectedItem[] = [];
  const validFacts: KnowledgeFact[] = [];
  const validLexicon: ConceptLexiconEntry[] = [];
  const activeProposedRulesById = new Map<string, ValidatedProposedRule>();

  for (const [index, raw] of (proposal.facts ?? []).entries()) {
    const parsed = knowledgeFactSchema.safeParse(raw);
    if (parsed.success) {
      validFacts.push(parsed.data);
    } else {
      const id = extractRawId(raw);
      rejected.push({
        kind: "fact",
        stage: "schema",
        index,
        ...(id !== undefined ? { id } : {}),
        reason: formatSchemaError(parsed.error),
        raw
      });
    }
  }

  for (const [index, raw] of (proposal.lexicon ?? []).entries()) {
    const parsed = conceptLexiconEntrySchema.safeParse(raw);
    if (parsed.success) {
      validLexicon.push(parsed.data);
    } else {
      const id = extractRawId(raw);
      rejected.push({
        kind: "lexicon",
        stage: "schema",
        index,
        ...(id !== undefined ? { id } : {}),
        reason: formatSchemaError(parsed.error),
        raw
      });
    }
  }

  for (const [index, raw] of (proposal.rules ?? []).entries()) {
    const parsed = connectionRuleSchema.safeParse(raw);
    if (parsed.success) {
      activeProposedRulesById.set(parsed.data.id, {
        index,
        rule: parsed.data,
        raw
      });
    } else {
      const id = extractRawId(raw);
      rejected.push({
        kind: "rule",
        stage: "schema",
        index,
        ...(id !== undefined ? { id } : {}),
        reason: formatSchemaError(parsed.error),
        raw
      });
    }
  }

  let candidatePack = buildCandidatePack(
    normalizedBasePack,
    input.nextVersion,
    environmentId,
    createdAtMs,
    validFacts,
    validLexicon,
    [...activeProposedRulesById.values()].map((entry) => entry.rule)
  );

  let verified = true;
  let verificationIssues: readonly KnowledgePackVerificationIssue[] = [];

  if (input.verify !== undefined) {
    while (true) {
      const outcome = await input.verify(candidatePack);
      verificationIssues = outcome.issues;
      if (outcome.ok) {
        verified = true;
        break;
      }

      const offendingByRuleId = findOffendingProposedRuleIssues(
        outcome.issues,
        activeProposedRulesById
      );
      if (offendingByRuleId.size === 0) {
        verified = false;
        break;
      }

      const sortedOffendingIds = [...offendingByRuleId.keys()].sort(compareCodeUnits);
      for (const ruleId of sortedOffendingIds) {
        const entry = activeProposedRulesById.get(ruleId);
        const ruleIssues = offendingByRuleId.get(ruleId);
        if (entry === undefined || ruleIssues === undefined) {
          continue;
        }
        activeProposedRulesById.delete(ruleId);
        rejected.push({
          kind: "rule",
          stage: "verification",
          index: entry.index,
          id: ruleId,
          reason: ruleIssues.map((issue) => `${issue.code}: ${issue.message}`).join("; "),
          issues: ruleIssues,
          raw: entry.raw
        });
      }

      candidatePack = buildCandidatePack(
        normalizedBasePack,
        input.nextVersion,
        environmentId,
        createdAtMs,
        validFacts,
        validLexicon,
        [...activeProposedRulesById.values()].map((entry) => entry.rule)
      );
    }
  }

  const accepted = {
    facts: deduplicateById(validFacts),
    lexicon: deduplicateById(validLexicon),
    rules: sortById([...activeProposedRulesById.values()].map((entry) => entry.rule))
  };

  const diff = diffKnowledgePacks(normalizedBasePack, candidatePack);

  return {
    pack: candidatePack,
    diff,
    accepted,
    rejected,
    verified,
    verificationIssues
  };
}
