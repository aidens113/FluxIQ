import sqlite3 from "sqlite3";
import {
  computeKnowledgePackDigest,
  conceptLexiconEntrySchema,
  connectionRuleSchema,
  knowledgeFactSchema,
  knowledgePackSchema,
  serializeCanonicalJson,
  symbolicObservationSchema,
  viewStateDiffSchema,
  type ConceptLexiconEntry,
  type ConnectionRule,
  type KnowledgeFact,
  type KnowledgePack
} from "@fluxiq/contracts/connections";
import type { CounterexampleRecord } from "../../../../runtime/connections/learning/index.ts";
import { CONNECTIONS_WORKSPACE_SCHEMA_STATEMENTS } from "./schema.ts";
import type {
  ConnectionsWorkspaceDatabaseInput,
  ConnectionsWorkspaceScope,
  ConnectionsWorkspaceSqlExecutor,
  ConnectionsWorkspaceStore,
  ExportWorkspacePackInput,
  GetWorkspaceRuleInput,
  ListWorkspaceCounterexamplesInput,
  ListWorkspaceRulesInput,
  RecordWorkspaceCounterexampleInput,
  UpsertWorkspaceFactInput,
  UpsertWorkspaceLexiconInput,
  UpsertWorkspaceRuleInput
} from "./types.ts";

function parseCounterexampleRecord(raw: unknown): CounterexampleRecord {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("connections_workspace_store.invalid_counterexample_record");
  }
  const obj = raw as Record<string, unknown>;
  const assertNonEmptyString = (field: string): string => {
    const val = obj[field];
    if (typeof val !== "string" || val.length === 0) {
      throw new Error(`connections_workspace_store.invalid_counterexample_${field}`);
    }
    return val;
  };
  const classification = obj.classification;
  if (classification !== "logical_counterexample" && classification !== "environment_fault") {
    throw new Error("connections_workspace_store.invalid_counterexample_classification");
  }
  if (typeof obj.recordedAtMs !== "number" || !Number.isFinite(obj.recordedAtMs) || obj.recordedAtMs < 0) {
    throw new Error("connections_workspace_store.invalid_counterexample_recordedAtMs");
  }
  if (!Array.isArray(obj.beforeObservations) || !Array.isArray(obj.afterObservations)) {
    throw new Error("connections_workspace_store.invalid_counterexample_observations");
  }
  const targetNodeId = obj.targetNodeId;
  if (targetNodeId !== undefined && (typeof targetNodeId !== "string" || targetNodeId.length === 0)) {
    throw new Error("connections_workspace_store.invalid_counterexample_targetNodeId");
  }
  const errorKind = obj.errorKind;
  if (errorKind !== undefined && (typeof errorKind !== "string" || errorKind.length === 0)) {
    throw new Error("connections_workspace_store.invalid_counterexample_errorKind");
  }
  return {
    counterexampleId: assertNonEmptyString("counterexampleId"),
    ruleId: assertNonEmptyString("ruleId"),
    sampleId: assertNonEmptyString("sampleId"),
    contextKey: assertNonEmptyString("contextKey"),
    classification,
    action: assertNonEmptyString("action"),
    ...(targetNodeId !== undefined ? { targetNodeId } : {}),
    reason: assertNonEmptyString("reason"),
    beforeObservations: obj.beforeObservations.map((entry) => symbolicObservationSchema.parse(entry)),
    afterObservations: obj.afterObservations.map((entry) => symbolicObservationSchema.parse(entry)),
    stateDiff: viewStateDiffSchema.parse(obj.stateDiff),
    recordedAtMs: obj.recordedAtMs,
    ...(errorKind !== undefined ? { errorKind } : {})
  };
}

type PayloadRow = {
  readonly payloadJson: string;
};

function isRawSqliteDatabase(
  input: ConnectionsWorkspaceDatabaseInput
): input is sqlite3.Database {
  return input instanceof sqlite3.Database;
}

function adaptSqliteDatabase(db: sqlite3.Database): ConnectionsWorkspaceSqlExecutor {
  return {
    run(sql: string, params: readonly unknown[] = []): Promise<{ changes: number; lastID: number }> {
      return new Promise((resolve, reject) => {
        db.run(sql, [...params], function onRun(error) {
          if (error) {
            reject(error);
            return;
          }
          resolve({ changes: this.changes, lastID: this.lastID });
        });
      });
    },
    get<T>(sql: string, params: readonly unknown[] = []): Promise<T | undefined> {
      return new Promise((resolve, reject) => {
        db.get(sql, [...params], (error, row) => {
          if (error) {
            reject(error);
            return;
          }
          resolve(row as T | undefined);
        });
      });
    },
    all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
      return new Promise((resolve, reject) => {
        db.all(sql, [...params], (error, rows) => {
          if (error) {
            reject(error);
            return;
          }
          resolve((rows ?? []) as T[]);
        });
      });
    },
    exec(script: string): Promise<void> {
      return new Promise((resolve, reject) => {
        db.exec(script, (error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }
  };
}

function assertNonEmptyScope(scope: ConnectionsWorkspaceScope): {
  readonly projectId: string;
  readonly environmentId: string;
} {
  const projectId = scope.projectId.trim();
  const environmentId = scope.environmentId.trim();
  if (projectId.length === 0) {
    throw new Error("connections_workspace_store.invalid_project_id");
  }
  if (environmentId.length === 0) {
    throw new Error("connections_workspace_store.invalid_environment_id");
  }
  return { projectId, environmentId };
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/**
 * Creates a SQLite-backed L2.5 workspace store persisting learned `ConnectionRule`s,
 * `KnowledgeFact`s, `ConceptLexiconEntry`s, and `CounterexampleRecord`s per `(projectId, environmentId)`,
 * with canonical validated `KnowledgePack` export (`layer: "l2_5_workspace"` + SHA-256 digest).
 */
export function createConnectionsWorkspaceStore(
  db: ConnectionsWorkspaceDatabaseInput
): ConnectionsWorkspaceStore {
  const executor: ConnectionsWorkspaceSqlExecutor = isRawSqliteDatabase(db)
    ? adaptSqliteDatabase(db)
    : db;

  let initPromise: Promise<void> | undefined;

  async function initialize(): Promise<void> {
    if (initPromise !== undefined) {
      return initPromise;
    }
    initPromise = (async () => {
      if (executor.exec !== undefined) {
        await executor.exec(`${CONNECTIONS_WORKSPACE_SCHEMA_STATEMENTS.join(";\n")};`);
        return;
      }
      for (const statement of CONNECTIONS_WORKSPACE_SCHEMA_STATEMENTS) {
        await executor.run(statement);
      }
    })();

    try {
      await initPromise;
    } catch (error) {
      initPromise = undefined;
      throw error;
    }
  }

  async function upsertRule(input: UpsertWorkspaceRuleInput): Promise<ConnectionRule> {
    await initialize();
    const { projectId, environmentId } = assertNonEmptyScope(input);
    const validated = connectionRuleSchema.parse(input.rule);
    const nowMs = input.nowMs ?? validated.provenance.updatedAtMs ?? validated.provenance.recencyMs;
    const enabled = validated.enabled === false ? 0 : 1;
    const payloadJson = serializeCanonicalJson(validated);

    await executor.run(
      `INSERT INTO connections_workspace_rules (
        project_id,
        environment_id,
        rule_id,
        rule_kind,
        layer,
        evidence_grade,
        enabled,
        payload_json,
        created_at_ms,
        updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id, environment_id, rule_id) DO UPDATE SET
        rule_kind = excluded.rule_kind,
        layer = excluded.layer,
        evidence_grade = excluded.evidence_grade,
        enabled = excluded.enabled,
        payload_json = excluded.payload_json,
        updated_at_ms = excluded.updated_at_ms`,
      [
        projectId,
        environmentId,
        validated.id,
        validated.kind,
        validated.layer,
        validated.evidenceGrade,
        enabled,
        payloadJson,
        nowMs,
        nowMs
      ]
    );

    return structuredClone(validated);
  }

  async function getRule(input: GetWorkspaceRuleInput): Promise<ConnectionRule | undefined> {
    await initialize();
    const { projectId, environmentId } = assertNonEmptyScope(input);
    const row = await executor.get<PayloadRow>(
      `SELECT payload_json AS payloadJson
         FROM connections_workspace_rules
        WHERE project_id = ? AND environment_id = ? AND rule_id = ?`,
      [projectId, environmentId, input.ruleId]
    );
    if (row === undefined) return undefined;
    return connectionRuleSchema.parse(JSON.parse(row.payloadJson));
  }

  async function listRules(input: ListWorkspaceRulesInput): Promise<ConnectionRule[]> {
    await initialize();
    const { projectId, environmentId } = assertNonEmptyScope(input);

    const conditions = ["project_id = ?", "environment_id = ?"];
    const params: unknown[] = [projectId, environmentId];

    if (input.kind !== undefined) {
      conditions.push("rule_kind = ?");
      params.push(input.kind);
    }
    if (input.evidenceGrade !== undefined) {
      conditions.push("evidence_grade = ?");
      params.push(input.evidenceGrade);
    }
    if (input.includeDisabled !== true) {
      conditions.push("enabled = 1");
    }

    const rows = await executor.all<PayloadRow>(
      `SELECT payload_json AS payloadJson
         FROM connections_workspace_rules
        WHERE ${conditions.join(" AND ")}
        ORDER BY rule_id ASC`,
      params
    );

    return rows.map((row) => connectionRuleSchema.parse(JSON.parse(row.payloadJson)));
  }

  async function deleteRule(input: GetWorkspaceRuleInput): Promise<boolean> {
    await initialize();
    const { projectId, environmentId } = assertNonEmptyScope(input);
    const result = await executor.run(
      `DELETE FROM connections_workspace_rules
        WHERE project_id = ? AND environment_id = ? AND rule_id = ?`,
      [projectId, environmentId, input.ruleId]
    );
    return result.changes > 0;
  }

  async function upsertFact(input: UpsertWorkspaceFactInput): Promise<KnowledgeFact> {
    await initialize();
    const { projectId, environmentId } = assertNonEmptyScope(input);
    const validated = knowledgeFactSchema.parse(input.fact);
    const nowMs = input.nowMs ?? Date.now();
    const payloadJson = serializeCanonicalJson(validated);

    await executor.run(
      `INSERT INTO connections_workspace_facts (
        project_id,
        environment_id,
        fact_id,
        predicate,
        layer,
        evidence_grade,
        payload_json,
        created_at_ms,
        updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id, environment_id, fact_id) DO UPDATE SET
        predicate = excluded.predicate,
        layer = excluded.layer,
        evidence_grade = excluded.evidence_grade,
        payload_json = excluded.payload_json,
        updated_at_ms = excluded.updated_at_ms`,
      [
        projectId,
        environmentId,
        validated.id,
        validated.predicate,
        validated.layer,
        validated.evidenceGrade,
        payloadJson,
        nowMs,
        nowMs
      ]
    );

    return structuredClone(validated);
  }

  async function listFacts(scope: ConnectionsWorkspaceScope): Promise<KnowledgeFact[]> {
    await initialize();
    const { projectId, environmentId } = assertNonEmptyScope(scope);
    const rows = await executor.all<PayloadRow>(
      `SELECT payload_json AS payloadJson
         FROM connections_workspace_facts
        WHERE project_id = ? AND environment_id = ?
        ORDER BY fact_id ASC`,
      [projectId, environmentId]
    );
    return rows.map((row) => knowledgeFactSchema.parse(JSON.parse(row.payloadJson)));
  }

  async function upsertLexiconEntry(
    input: UpsertWorkspaceLexiconInput
  ): Promise<ConceptLexiconEntry> {
    await initialize();
    const { projectId, environmentId } = assertNonEmptyScope(input);
    const validated = conceptLexiconEntrySchema.parse(input.entry);
    const nowMs = input.nowMs ?? Date.now();
    const payloadJson = serializeCanonicalJson(validated);

    await executor.run(
      `INSERT INTO connections_workspace_lexicon (
        project_id,
        environment_id,
        entry_id,
        concept,
        layer,
        evidence_grade,
        payload_json,
        created_at_ms,
        updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id, environment_id, entry_id) DO UPDATE SET
        concept = excluded.concept,
        layer = excluded.layer,
        evidence_grade = excluded.evidence_grade,
        payload_json = excluded.payload_json,
        updated_at_ms = excluded.updated_at_ms`,
      [
        projectId,
        environmentId,
        validated.id,
        validated.concept,
        validated.layer,
        validated.evidenceGrade,
        payloadJson,
        nowMs,
        nowMs
      ]
    );

    return structuredClone(validated);
  }

  async function listLexiconEntries(
    scope: ConnectionsWorkspaceScope
  ): Promise<ConceptLexiconEntry[]> {
    await initialize();
    const { projectId, environmentId } = assertNonEmptyScope(scope);
    const rows = await executor.all<PayloadRow>(
      `SELECT payload_json AS payloadJson
         FROM connections_workspace_lexicon
        WHERE project_id = ? AND environment_id = ?
        ORDER BY entry_id ASC`,
      [projectId, environmentId]
    );
    return rows.map((row) => conceptLexiconEntrySchema.parse(JSON.parse(row.payloadJson)));
  }

  async function recordCounterexample(
    input: RecordWorkspaceCounterexampleInput
  ): Promise<CounterexampleRecord> {
    await initialize();
    const { projectId, environmentId } = assertNonEmptyScope(input);
    const validated = parseCounterexampleRecord(input.counterexample);
    const payloadJson = serializeCanonicalJson(validated);

    await executor.run(
      `INSERT INTO connections_workspace_counterexamples (
        project_id,
        environment_id,
        counterexample_id,
        rule_id,
        sample_id,
        classification,
        action,
        payload_json,
        recorded_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id, environment_id, counterexample_id) DO UPDATE SET
        rule_id = excluded.rule_id,
        sample_id = excluded.sample_id,
        classification = excluded.classification,
        action = excluded.action,
        payload_json = excluded.payload_json,
        recorded_at_ms = excluded.recorded_at_ms`,
      [
        projectId,
        environmentId,
        validated.counterexampleId,
        validated.ruleId,
        validated.sampleId,
        validated.classification,
        validated.action,
        payloadJson,
        validated.recordedAtMs
      ]
    );

    return structuredClone(validated) as CounterexampleRecord;
  }

  async function listCounterexamples(
    input: ListWorkspaceCounterexamplesInput
  ): Promise<CounterexampleRecord[]> {
    await initialize();
    const { projectId, environmentId } = assertNonEmptyScope(input);

    const conditions = ["project_id = ?", "environment_id = ?"];
    const params: unknown[] = [projectId, environmentId];

    if (input.ruleId !== undefined) {
      conditions.push("rule_id = ?");
      params.push(input.ruleId);
    }
    if (input.classification !== undefined) {
      conditions.push("classification = ?");
      params.push(input.classification);
    }

    const rows = await executor.all<PayloadRow>(
      `SELECT payload_json AS payloadJson
         FROM connections_workspace_counterexamples
        WHERE ${conditions.join(" AND ")}
        ORDER BY recorded_at_ms ASC, counterexample_id ASC`,
      params
    );

    return rows.map((row) => parseCounterexampleRecord(JSON.parse(row.payloadJson)));
  }

  async function exportWorkspacePack(input: ExportWorkspacePackInput): Promise<KnowledgePack> {
    await initialize();
    const { projectId, environmentId } = assertNonEmptyScope(input);

    const [facts, lexicon, allRules] = await Promise.all([
      listFacts({ projectId, environmentId }),
      listLexiconEntries({ projectId, environmentId }),
      listRules({ projectId, environmentId, includeDisabled: false })
    ]);

    const filteredRules =
      input.includeRefuted === true
        ? allRules
        : allRules.filter((rule) => rule.evidenceGrade !== "refuted");

    const sortedFacts = [...facts].sort((left, right) => compareCodeUnits(left.id, right.id));
    const sortedLexicon = [...lexicon].sort((left, right) => compareCodeUnits(left.id, right.id));
    const sortedRules = [...filteredRules].sort((left, right) =>
      compareCodeUnits(left.id, right.id)
    );

    const packPayload = {
      schemaVersion: "1.0.0",
      id: input.packId ?? `workspace.${projectId}.${environmentId}`,
      version: input.version ?? "0.1.0",
      name: input.name ?? `Workspace Learned Pack (${projectId} / ${environmentId})`,
      ...(input.description !== undefined ? { description: input.description } : {}),
      layer: "l2_5_workspace" as const,
      environmentId,
      ...(input.createdAtMs !== undefined ? { createdAtMs: input.createdAtMs } : {}),
      ...(input.dependsOn !== undefined && input.dependsOn.length > 0
        ? { dependsOn: [...input.dependsOn] }
        : {}),
      facts: sortedFacts,
      lexicon: sortedLexicon,
      rules: sortedRules
    } satisfies Omit<KnowledgePack, "digest">;

    const digest = computeKnowledgePackDigest(packPayload);
    return knowledgePackSchema.parse({
      ...packPayload,
      digest
    });
  }

  return {
    initialize,
    upsertRule,
    getRule,
    listRules,
    deleteRule,
    upsertFact,
    listFacts,
    upsertLexiconEntry,
    listLexiconEntries,
    recordCounterexample,
    listCounterexamples,
    exportWorkspacePack
  };
}
