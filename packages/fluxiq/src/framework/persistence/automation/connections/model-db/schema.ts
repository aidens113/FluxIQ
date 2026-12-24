import sqlite3 from "sqlite3";

export const MODEL_DB_FORMAT_VERSION = 1;

export const RULE_TRIGGER_KIND = {
  action: 0,
  predicate: 1,
  concept: 2
} as const;

export type RuleTriggerKindCode = (typeof RULE_TRIGGER_KIND)[keyof typeof RULE_TRIGGER_KIND];

/** Base tables for the binary-indexed Model Database (zero JSON text columns). */
export const MODEL_DB_TABLE_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS symbols (
    id INTEGER PRIMARY KEY,
    text TEXT UNIQUE NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS facts (
    id TEXT PRIMARY KEY,
    pred_id INTEGER NOT NULL,
    arg0_id INTEGER,
    arg1_id INTEGER,
    layer INTEGER NOT NULL,
    payload BLOB NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS lexicon (
    id TEXT PRIMARY KEY,
    concept_id INTEGER NOT NULL,
    polarity INTEGER NOT NULL,
    layer INTEGER NOT NULL,
    payload BLOB NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS lexicon_tokens (
    token_id INTEGER NOT NULL,
    entry_id TEXT NOT NULL,
    is_phrase INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS rules (
    id TEXT PRIMARY KEY,
    kind INTEGER NOT NULL,
    stratum INTEGER NOT NULL,
    layer INTEGER NOT NULL,
    grade INTEGER NOT NULL,
    support_count INTEGER NOT NULL,
    counterexample_count INTEGER NOT NULL,
    specificity INTEGER NOT NULL,
    payload BLOB NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS rule_triggers (
    trigger_kind INTEGER NOT NULL,
    trigger_sym_id INTEGER NOT NULL,
    rule_id TEXT NOT NULL
  )`
] as const;

/** Covering indexes deferred until after bulk inserts for maximum load speed. */
export const MODEL_DB_INDEX_STATEMENTS: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS idx_facts_pred_arg0 ON facts (pred_id, arg0_id)`,
  `CREATE INDEX IF NOT EXISTS idx_facts_arg0_pred ON facts (arg0_id, pred_id)`,
  `CREATE INDEX IF NOT EXISTS idx_facts_arg1_pred ON facts (arg1_id, pred_id)`,
  `CREATE INDEX IF NOT EXISTS idx_lexicon_concept ON lexicon (concept_id)`,
  `CREATE INDEX IF NOT EXISTS idx_lexicon_tokens_token ON lexicon_tokens (token_id, entry_id)`,
  `CREATE INDEX IF NOT EXISTS idx_lexicon_tokens_entry ON lexicon_tokens (entry_id)`,
  `CREATE INDEX IF NOT EXISTS idx_rules_layer_kind ON rules (layer, kind)`,
  `CREATE INDEX IF NOT EXISTS idx_rule_triggers_lookup ON rule_triggers (trigger_kind, trigger_sym_id, rule_id)`,
  `CREATE INDEX IF NOT EXISTS idx_rule_triggers_rule ON rule_triggers (rule_id)`
] as const;

/** Promise-based prepared statement wrapper for fast bulk inserts. */
export interface SqlitePreparedStatement {
  run(params?: readonly unknown[]): Promise<{ changes: number; lastID: number }>;
  finalize(): Promise<void>;
}

/** Promise-based SQLite handle used by Model Database readers and writers. */
export interface SqliteHandle {
  run(sql: string, params?: readonly unknown[]): Promise<{ changes: number; lastID: number }>;
  get<T>(sql: string, params?: readonly unknown[]): Promise<T | undefined>;
  all<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  exec(script: string): Promise<void>;
  prepare(sql: string): Promise<SqlitePreparedStatement>;
  close(): Promise<void>;
}

/** Opens a SQLite database with explicit mode flags and wraps it in an async handle. */
export function openSqliteHandle(filePath: string, mode: number): Promise<SqliteHandle> {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(filePath, mode, (openError) => {
      if (openError) {
        reject(openError);
        return;
      }

      const handle: SqliteHandle = {
        run(sql: string, params: readonly unknown[] = []): Promise<{ changes: number; lastID: number }> {
          return new Promise((res, rej) => {
            db.run(sql, [...params], function onRun(error) {
              if (error) {
                rej(error);
                return;
              }
              res({ changes: this.changes, lastID: this.lastID });
            });
          });
        },
        get<T>(sql: string, params: readonly unknown[] = []): Promise<T | undefined> {
          return new Promise((res, rej) => {
            db.get(sql, [...params], (error, row) => {
              if (error) {
                rej(error);
                return;
              }
              res(row as T | undefined);
            });
          });
        },
        all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
          return new Promise((res, rej) => {
            db.all(sql, [...params], (error, rows) => {
              if (error) {
                rej(error);
                return;
              }
              res((rows ?? []) as T[]);
            });
          });
        },
        exec(script: string): Promise<void> {
          return new Promise((res, rej) => {
            db.exec(script, (error) => {
              if (error) {
                rej(error);
                return;
              }
              res();
            });
          });
        },
        prepare(sql: string): Promise<SqlitePreparedStatement> {
          return new Promise((res, rej) => {
            const stmt = db.prepare(sql, (error) => {
              if (error) {
                rej(error);
                return;
              }
              res({
                run(params: readonly unknown[] = []): Promise<{ changes: number; lastID: number }> {
                  return new Promise((runRes, runRej) => {
                    stmt.run([...params], function onStmtRun(runError) {
                      if (runError) {
                        runRej(runError);
                        return;
                      }
                      runRes({ changes: this.changes, lastID: this.lastID });
                    });
                  });
                },
                finalize(): Promise<void> {
                  return new Promise((finRes, finRej) => {
                    stmt.finalize((finError) => {
                      if (finError) {
                        finRej(finError);
                        return;
                      }
                      finRes();
                    });
                  });
                }
              });
            });
          });
        },
        close(): Promise<void> {
          return new Promise((res, rej) => {
            db.close((error) => {
              if (error) {
                rej(error);
                return;
              }
              res();
            });
          });
        }
      };

      resolve(handle);
    });
  });
}

/** Converts a `Uint8Array` into a Node `Buffer` for SQLite BLOB binding. */
export function toSqliteBlob(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Converts a SQLite BLOB column value (`Buffer` or `Uint8Array`) into a `Uint8Array` view. */
export function fromSqliteBlob(value: Uint8Array | Buffer): Uint8Array {
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
}
