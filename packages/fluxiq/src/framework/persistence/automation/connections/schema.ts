/** SQLite DDL statements creating the L2.5 workspace symbolic knowledge tables and indexes. */
export const CONNECTIONS_WORKSPACE_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS connections_workspace_rules (
    project_id TEXT NOT NULL,
    environment_id TEXT NOT NULL,
    rule_id TEXT NOT NULL,
    rule_kind TEXT NOT NULL,
    layer TEXT NOT NULL,
    evidence_grade TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    payload_json TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    PRIMARY KEY (project_id, environment_id, rule_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_connections_workspace_rules_scope
    ON connections_workspace_rules (project_id, environment_id, rule_kind, evidence_grade)`,
  `CREATE TABLE IF NOT EXISTS connections_workspace_facts (
    project_id TEXT NOT NULL,
    environment_id TEXT NOT NULL,
    fact_id TEXT NOT NULL,
    predicate TEXT NOT NULL,
    layer TEXT NOT NULL,
    evidence_grade TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    PRIMARY KEY (project_id, environment_id, fact_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_connections_workspace_facts_scope
    ON connections_workspace_facts (project_id, environment_id, predicate)`,
  `CREATE TABLE IF NOT EXISTS connections_workspace_lexicon (
    project_id TEXT NOT NULL,
    environment_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    concept TEXT NOT NULL,
    layer TEXT NOT NULL,
    evidence_grade TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    PRIMARY KEY (project_id, environment_id, entry_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_connections_workspace_lexicon_scope
    ON connections_workspace_lexicon (project_id, environment_id, concept)`,
  `CREATE TABLE IF NOT EXISTS connections_workspace_counterexamples (
    project_id TEXT NOT NULL,
    environment_id TEXT NOT NULL,
    counterexample_id TEXT NOT NULL,
    rule_id TEXT NOT NULL,
    sample_id TEXT NOT NULL,
    classification TEXT NOT NULL,
    action TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    recorded_at_ms INTEGER NOT NULL,
    PRIMARY KEY (project_id, environment_id, counterexample_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_connections_workspace_counterexamples_rule
    ON connections_workspace_counterexamples (project_id, environment_id, rule_id, classification)`
] as const;
