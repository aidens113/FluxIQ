import type sqlite3 from "sqlite3";
import type {
  ConceptLexiconEntry,
  ConnectionRule,
  EvidenceGrade,
  KnowledgeFact,
  KnowledgePack
} from "@fluxiq/contracts/connections";
import type { CounterexampleRecord } from "../../../../runtime/connections/learning/index.ts";

/** Async SQL executor contract compatible with AutomationStudioProjectDatabase and custom wrappers. */
export type ConnectionsWorkspaceSqlExecutor = {
  run(sql: string, params?: readonly unknown[]): Promise<{ changes: number; lastID: number }>;
  get<T>(sql: string, params?: readonly unknown[]): Promise<T | undefined>;
  all<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  exec?(script: string): Promise<void>;
};

/** Accepted database handle for `createConnectionsWorkspaceStore`: a raw `sqlite3.Database` or async SQL executor. */
export type ConnectionsWorkspaceDatabaseInput = sqlite3.Database | ConnectionsWorkspaceSqlExecutor;

/** Project and environment partitioning key for persisted L2.5 workspace knowledge. */
export type ConnectionsWorkspaceScope = {
  readonly projectId: string;
  readonly environmentId: string;
};

export type UpsertWorkspaceRuleInput = ConnectionsWorkspaceScope & {
  readonly rule: ConnectionRule;
  readonly nowMs?: number;
};

export type GetWorkspaceRuleInput = ConnectionsWorkspaceScope & {
  readonly ruleId: string;
};

export type ListWorkspaceRulesInput = ConnectionsWorkspaceScope & {
  readonly kind?: ConnectionRule["kind"];
  readonly evidenceGrade?: EvidenceGrade;
  readonly includeDisabled?: boolean;
};

export type UpsertWorkspaceFactInput = ConnectionsWorkspaceScope & {
  readonly fact: KnowledgeFact;
  readonly nowMs?: number;
};

export type UpsertWorkspaceLexiconInput = ConnectionsWorkspaceScope & {
  readonly entry: ConceptLexiconEntry;
  readonly nowMs?: number;
};

export type RecordWorkspaceCounterexampleInput = ConnectionsWorkspaceScope & {
  readonly counterexample: CounterexampleRecord;
};

export type ListWorkspaceCounterexamplesInput = ConnectionsWorkspaceScope & {
  readonly ruleId?: string;
  readonly classification?: CounterexampleRecord["classification"];
};

export type ExportWorkspacePackInput = ConnectionsWorkspaceScope & {
  readonly packId?: string;
  readonly version?: string;
  readonly name?: string;
  readonly description?: string;
  readonly dependsOn?: readonly string[];
  readonly includeRefuted?: boolean;
  readonly createdAtMs?: number;
};

/** SQLite-backed L2.5 workspace store for learned rules, facts, lexicon entries, and counterexamples. */
export type ConnectionsWorkspaceStore = {
  initialize(): Promise<void>;
  upsertRule(input: UpsertWorkspaceRuleInput): Promise<ConnectionRule>;
  getRule(input: GetWorkspaceRuleInput): Promise<ConnectionRule | undefined>;
  listRules(input: ListWorkspaceRulesInput): Promise<ConnectionRule[]>;
  deleteRule(input: GetWorkspaceRuleInput): Promise<boolean>;
  upsertFact(input: UpsertWorkspaceFactInput): Promise<KnowledgeFact>;
  listFacts(scope: ConnectionsWorkspaceScope): Promise<KnowledgeFact[]>;
  upsertLexiconEntry(input: UpsertWorkspaceLexiconInput): Promise<ConceptLexiconEntry>;
  listLexiconEntries(scope: ConnectionsWorkspaceScope): Promise<ConceptLexiconEntry[]>;
  recordCounterexample(input: RecordWorkspaceCounterexampleInput): Promise<CounterexampleRecord>;
  listCounterexamples(input: ListWorkspaceCounterexamplesInput): Promise<CounterexampleRecord[]>;
  exportWorkspacePack(input: ExportWorkspacePackInput): Promise<KnowledgePack>;
};
