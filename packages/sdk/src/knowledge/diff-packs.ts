import {
  computeKnowledgePackDigest,
  serializeCanonicalJson,
  type ConceptLexiconEntry,
  type ConnectionRule,
  type FactTerm,
  type KnowledgeFact,
  type KnowledgePack
} from "@fluxiq/contracts/connections";
import type {
  KnowledgePackDiff,
  KnowledgePackSectionDiff,
  KnowledgePackUpdatedEntry
} from "./types.ts";

const ORDER_BEFORE = -1;
const ORDER_AFTER = 1;
const ORDER_EQUAL = 0;

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return ORDER_BEFORE;
  if (left > right) return ORDER_AFTER;
  return ORDER_EQUAL;
}

function indexById<T extends { readonly id: string }>(items: readonly T[]): Map<string, T> {
  const indexed = new Map<string, T>();
  for (const item of items) {
    indexed.set(item.id, item);
  }
  return indexed;
}

function diffSection<T extends { readonly id: string }>(
  beforeItems: readonly T[],
  afterItems: readonly T[]
): KnowledgePackSectionDiff<T> {
  const beforeMap = indexById(beforeItems);
  const afterMap = indexById(afterItems);
  const allIds = new Set<string>([...beforeMap.keys(), ...afterMap.keys()]);
  const sortedIds = [...allIds].sort(compareCodeUnits);

  const added: T[] = [];
  const updated: KnowledgePackUpdatedEntry<T>[] = [];
  const removed: T[] = [];

  for (const id of sortedIds) {
    const beforeItem = beforeMap.get(id);
    const afterItem = afterMap.get(id);
    if (beforeItem === undefined && afterItem !== undefined) {
      added.push(afterItem);
    } else if (beforeItem !== undefined && afterItem === undefined) {
      removed.push(beforeItem);
    } else if (beforeItem !== undefined && afterItem !== undefined) {
      if (serializeCanonicalJson(beforeItem) !== serializeCanonicalJson(afterItem)) {
        updated.push({ id, before: beforeItem, after: afterItem });
      }
    }
  }

  return { added, updated, removed };
}

/**
 * Computes deterministic added, updated, and removed lists for `facts`, `lexicon`,
 * and `rules` between two `KnowledgePack` snapshots.
 */
export function diffKnowledgePacks(before: KnowledgePack, after: KnowledgePack): KnowledgePackDiff {
  const facts = diffSection(before.facts, after.facts);
  const lexicon = diffSection(before.lexicon, after.lexicon);
  const rules = diffSection(before.rules, after.rules);

  const beforeDigest = computeKnowledgePackDigest(before);
  const afterDigest = computeKnowledgePackDigest(after);

  const summary = {
    factsAdded: facts.added.length,
    factsUpdated: facts.updated.length,
    factsRemoved: facts.removed.length,
    lexiconAdded: lexicon.added.length,
    lexiconUpdated: lexicon.updated.length,
    lexiconRemoved: lexicon.removed.length,
    rulesAdded: rules.added.length,
    rulesUpdated: rules.updated.length,
    rulesRemoved: rules.removed.length
  };

  const hasEntryChanges =
    summary.factsAdded > 0 ||
    summary.factsUpdated > 0 ||
    summary.factsRemoved > 0 ||
    summary.lexiconAdded > 0 ||
    summary.lexiconUpdated > 0 ||
    summary.lexiconRemoved > 0 ||
    summary.rulesAdded > 0 ||
    summary.rulesUpdated > 0 ||
    summary.rulesRemoved > 0;

  return {
    beforeId: before.id,
    afterId: after.id,
    beforeVersion: before.version,
    afterVersion: after.version,
    beforeDigest,
    afterDigest,
    hasChanges: hasEntryChanges || beforeDigest !== afterDigest,
    summary,
    facts,
    lexicon,
    rules
  };
}

function formatFactTerm(term: FactTerm): string {
  if (term.kind === "variable") {
    return `?${term.name}`;
  }
  if (term.kind === "nodeId") {
    return `#${term.nodeId}`;
  }
  return JSON.stringify(term.value);
}

function describeFact(fact: KnowledgeFact): string {
  const args = fact.args.map(formatFactTerm).join(", ");
  return `${fact.predicate}(${args}) [${fact.layer}, ${fact.evidenceGrade}]`;
}

function describeLexicon(entry: ConceptLexiconEntry): string {
  const forms = entry.surfaceForms.join(", ");
  return `${entry.concept} [${entry.polarity}] (${forms})`;
}

function describeRule(rule: ConnectionRule): string {
  if (rule.kind === "fact") {
    return `fact -> ${rule.assert.predicate} (stratum ${rule.stratum}, ${rule.layer}, ${rule.evidenceGrade})`;
  }
  if (rule.kind === "transition") {
    return `transition -> ${rule.do.action} (${rule.safety}, ${rule.layer}, ${rule.evidenceGrade})`;
  }
  return `method -> ${rule.goal.predicate} (${rule.steps.length} steps, ${rule.layer}, ${rule.evidenceGrade})`;
}

function appendSectionLines<T extends { readonly id: string }>(
  lines: string[],
  heading: string,
  section: KnowledgePackSectionDiff<T>,
  describe: (item: T) => string
): void {
  if (section.added.length === 0 && section.updated.length === 0 && section.removed.length === 0) {
    return;
  }
  lines.push(`${heading}:`);
  for (const item of section.added) {
    lines.push(`  + ${item.id}: ${describe(item)}`);
  }
  for (const change of section.updated) {
    const beforeDesc = describe(change.before);
    const afterDesc = describe(change.after);
    if (beforeDesc === afterDesc) {
      lines.push(`  ~ ${change.id}: ${afterDesc} (updated)`);
    } else {
      lines.push(`  ~ ${change.id}: ${beforeDesc} -> ${afterDesc}`);
    }
  }
  for (const item of section.removed) {
    lines.push(`  - ${item.id}: ${describe(item)}`);
  }
}

/** Formats a `KnowledgePackDiff` into a deterministic human-readable review report. */
export function formatKnowledgePackDiff(diff: KnowledgePackDiff): string {
  const packLabel =
    diff.beforeId === diff.afterId ? diff.afterId : `${diff.beforeId} -> ${diff.afterId}`;
  const lines: string[] = [
    `KnowledgePack Diff: ${packLabel} (${diff.beforeVersion} -> ${diff.afterVersion})`,
    `Digest: ${diff.beforeDigest} -> ${diff.afterDigest}`,
    `Summary: facts (+${diff.summary.factsAdded} ~${diff.summary.factsUpdated} -${diff.summary.factsRemoved}), lexicon (+${diff.summary.lexiconAdded} ~${diff.summary.lexiconUpdated} -${diff.summary.lexiconRemoved}), rules (+${diff.summary.rulesAdded} ~${diff.summary.rulesUpdated} -${diff.summary.rulesRemoved})`
  ];

  appendSectionLines(lines, "Facts", diff.facts, describeFact);
  appendSectionLines(lines, "Lexicon", diff.lexicon, describeLexicon);
  appendSectionLines(lines, "Rules", diff.rules, describeRule);

  const hasEntryDiff =
    diff.summary.factsAdded > 0 ||
    diff.summary.factsUpdated > 0 ||
    diff.summary.factsRemoved > 0 ||
    diff.summary.lexiconAdded > 0 ||
    diff.summary.lexiconUpdated > 0 ||
    diff.summary.lexiconRemoved > 0 ||
    diff.summary.rulesAdded > 0 ||
    diff.summary.rulesUpdated > 0 ||
    diff.summary.rulesRemoved > 0;

  if (!hasEntryDiff) {
    lines.push("No fact, lexicon, or rule entry changes.");
  }

  return lines.join("\n");
}
