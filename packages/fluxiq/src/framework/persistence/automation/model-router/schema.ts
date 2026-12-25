/** SQLite DDL statements storing MeritRouter settings, key health, endpoint health, discovered models, and usage logs. */
export const MODEL_ROUTER_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS model_router_settings (
    id TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS model_router_key_states (
    key_id TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS model_router_endpoint_health (
    endpoint_id TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS model_router_discovered_models (
    provider TEXT PRIMARY KEY,
    models_json TEXT NOT NULL,
    fetched_at_ms INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS model_router_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    tokens_in INTEGER NOT NULL,
    tokens_out INTEGER NOT NULL,
    at_ms INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_model_router_usage_key_at
    ON model_router_usage (key_id, at_ms)`
] as const;
