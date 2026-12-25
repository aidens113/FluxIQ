// SQLite-backed persistence adapter implementing `ModelRouterPersistencePort` without coupling `runtime/` to `programs/`.

import sqlite3 from "sqlite3";
import {
  DEFAULT_MODEL_ROUTER_SETTINGS,
  sanitizeModelRouterSettings,
  type ModelProviderId,
  type ModelRouterEndpointHealth,
  type ModelRouterSettings
} from "@fluxiq/contracts/platform";
import type {
  ModelRouterKeyState,
  ModelRouterPersistedState,
  ModelRouterPersistencePort,
  ModelRouterUsageRecord
} from "../../../../runtime/models/index.ts";
import { MODEL_ROUTER_SCHEMA_STATEMENTS } from "./schema.ts";

export type ModelRouterSqlExecutor = {
  run(sql: string, params?: readonly unknown[]): Promise<{ changes: number; lastID: number }>;
  get<T>(sql: string, params?: readonly unknown[]): Promise<T | undefined>;
  all<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  exec?(script: string): Promise<void>;
};

export type ModelRouterStoreInput = sqlite3.Database | ModelRouterSqlExecutor;

const SETTINGS_ROW_ID = "default";

function isRawSqliteDb(input: ModelRouterStoreInput): input is sqlite3.Database {
  return input instanceof sqlite3.Database;
}

function wrapSqliteDb(db: sqlite3.Database): ModelRouterSqlExecutor {
  return {
    run(sql, params = []) {
      return new Promise((resolve, reject) => {
        db.run(sql, [...params], function onRun(err) {
          if (err) reject(err);
          else resolve({ changes: this.changes, lastID: this.lastID });
        });
      });
    },
    get<T>(sql: string, params: readonly unknown[] = []) {
      return new Promise<T | undefined>((resolve, reject) => {
        db.get(sql, [...params], (err, row) => {
          if (err) reject(err);
          else resolve(row as T | undefined);
        });
      });
    },
    all<T>(sql: string, params: readonly unknown[] = []) {
      return new Promise<T[]>((resolve, reject) => {
        db.all(sql, [...params], (err, rows) => {
          if (err) reject(err);
          else resolve((rows ?? []) as T[]);
        });
      });
    },
    exec(script: string) {
      return new Promise((resolve, reject) => {
        db.exec(script, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    }
  };
}

function parseJsonRow<T>(raw: string): T {
  return JSON.parse(raw) as T;
}

export function createModelRouterSqliteStore(input: ModelRouterStoreInput): ModelRouterPersistencePort & { initialize(): Promise<void> } {
  const executor = isRawSqliteDb(input) ? wrapSqliteDb(input) : input;
  let initPromise: Promise<void> | undefined;

  const initialize = async (): Promise<void> => {
    initPromise ??= (async () => {
      if (executor.exec) {
        await executor.exec(`${MODEL_ROUTER_SCHEMA_STATEMENTS.join(";\n")};`);
      } else {
        for (const stmt of MODEL_ROUTER_SCHEMA_STATEMENTS) {
          await executor.run(stmt);
        }
      }
    })().catch((err: unknown) => {
      initPromise = undefined;
      throw err;
    });
    return initPromise;
  };

  return {
    initialize,
    async load(): Promise<Partial<ModelRouterPersistedState>> {
      await initialize();
      const settingsRow = await executor.get<{ payloadJson: string; updatedAtMs: number }>(
        "SELECT payload_json AS payloadJson, updated_at_ms AS updatedAtMs FROM model_router_settings WHERE id = ?",
        [SETTINGS_ROW_ID]
      );
      const keyStateRows = await executor.all<{ payloadJson: string }>(
        "SELECT payload_json AS payloadJson FROM model_router_key_states"
      );
      const healthRows = await executor.all<{ payloadJson: string }>(
        "SELECT payload_json AS payloadJson FROM model_router_endpoint_health"
      );
      const discoveredRows = await executor.all<{ provider: string; modelsJson: string }>(
        "SELECT provider, models_json AS modelsJson FROM model_router_discovered_models"
      );

      const parsedSettings = settingsRow ? parseJsonRow<ModelRouterSettings>(settingsRow.payloadJson) : null;
      const keyStates: ModelRouterKeyState[] = [];
      for (const row of keyStateRows) {
        const parsed = parseJsonRow<ModelRouterKeyState>(row.payloadJson);
        if (parsed && typeof parsed.keyId === "string") keyStates.push(parsed);
      }
      const endpointHealth: ModelRouterEndpointHealth[] = [];
      for (const row of healthRows) {
        const parsed = parseJsonRow<ModelRouterEndpointHealth>(row.payloadJson);
        if (parsed && typeof parsed.endpointId === "string") endpointHealth.push(parsed);
      }
      const discoveredModels: Record<string, string[]> = {};
      for (const row of discoveredRows) {
        const parsed = parseJsonRow<string[]>(row.modelsJson);
        if (Array.isArray(parsed)) discoveredModels[row.provider] = parsed.filter((id) => typeof id === "string");
      }

      return {
        settings: sanitizeModelRouterSettings(DEFAULT_MODEL_ROUTER_SETTINGS, parsedSettings ?? {}),
        settingsUpdatedAtMs: settingsRow?.updatedAtMs ?? 0,
        keyStates,
        endpointHealth,
        discoveredModels
      };
    },
    async saveSettings(settings: ModelRouterSettings, updatedAtMs: number): Promise<void> {
      await initialize();
      await executor.run(
        `INSERT INTO model_router_settings (id, payload_json, updated_at_ms) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at_ms = excluded.updated_at_ms`,
        [SETTINGS_ROW_ID, JSON.stringify(settings), updatedAtMs]
      );
    },
    async saveKeyState(state: ModelRouterKeyState): Promise<void> {
      await initialize();
      await executor.run(
        `INSERT INTO model_router_key_states (key_id, payload_json, updated_at_ms) VALUES (?, ?, ?)
         ON CONFLICT(key_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at_ms = excluded.updated_at_ms`,
        [state.keyId, JSON.stringify(state), state.updatedAtMs]
      );
    },
    async saveEndpointHealth(health: ModelRouterEndpointHealth): Promise<void> {
      await initialize();
      const updatedAtMs = health.lastUsedAtMs ?? health.lastProbedAtMs ?? Date.now();
      await executor.run(
        `INSERT INTO model_router_endpoint_health (endpoint_id, payload_json, updated_at_ms) VALUES (?, ?, ?)
         ON CONFLICT(endpoint_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at_ms = excluded.updated_at_ms`,
        [health.endpointId, JSON.stringify(health), updatedAtMs]
      );
    },
    async saveDiscoveredModels(provider: ModelProviderId, models: readonly string[], fetchedAtMs: number): Promise<void> {
      await initialize();
      await executor.run(
        `INSERT INTO model_router_discovered_models (provider, models_json, fetched_at_ms) VALUES (?, ?, ?)
         ON CONFLICT(provider) DO UPDATE SET models_json = excluded.models_json, fetched_at_ms = excluded.fetched_at_ms`,
        [provider, JSON.stringify(models), fetchedAtMs]
      );
    },
    async recordUsage(entry: ModelRouterUsageRecord): Promise<void> {
      await initialize();
      await executor.run(
        `INSERT INTO model_router_usage (key_id, provider, model, tokens_in, tokens_out, at_ms) VALUES (?, ?, ?, ?, ?, ?)`,
        [entry.keyId, entry.provider, entry.model, entry.tokensIn, entry.tokensOut, entry.atMs]
      );
    }
  };
}
