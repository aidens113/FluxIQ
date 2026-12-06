import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { serverStringSchema } from "../schemas/index.ts";

const SERVER = { kind: "server", layers: ["default", "server"], merge: "replace", carrier: "none" } as const;

function dirSetting(name: string, description: string, fallback: string, defaultValue?: string): SettingDefinition<string> {
  return {
    ...SERVER,
    key: `server.storage.${name}`,
    schema: serverStringSchema(),
    default: defaultValue,
    ...(defaultValue === undefined ? { derivedDefault: fallback } : {}),
    description
  };
}

/** Storage folder settings read when a FluxIQ host instance opens. */
export const SERVER_STORAGE_SETTINGS: readonly SettingDefinition<unknown>[] = Object.freeze([
  dirSetting("rootDir", "Host root directory.", "the current working directory."),
  dirSetting("fluxiqDir", "Directory under rootDir holding FluxIQ runtime state.", ".fluxiq", ".fluxiq"),
  dirSetting("dataDir", "Directory for framework-managed data files.", "derived from server.storage.fluxiqDir and the storage layout."),
  dirSetting("databasesDir", "Directory for framework-managed SQLite databases.", "derived from server.storage.fluxiqDir and the storage layout."),
  dirSetting("inputsDir", "Directory for runtime input snapshots.", "derived from server.storage.fluxiqDir and the storage layout."),
  dirSetting("outputsDir", "Directory for runtime output dispatch artifacts.", "derived from server.storage.fluxiqDir and the storage layout."),
  dirSetting("streamsDir", "Directory for stream checkpoints and buffers.", "derived from server.storage.fluxiqDir and the storage layout."),
  dirSetting("domainsDir", "Directory for host-project domain state.", "derived from server.storage.fluxiqDir."),
  dirSetting("domainProgramsDir", "Directory for domain-owned program modules.", "domains/<domainId>/programs."),
  dirSetting("domainInputsDir", "Directory for domain input definitions.", "domains/<domainId>/inputs."),
  dirSetting("domainOutputsDir", "Directory for domain output definitions.", "domains/<domainId>/outputs."),
  dirSetting("domainConfigsDir", "Directory for domain configuration files.", "derived from the active domain root."),
  dirSetting("domainDataDir", "Directory for domain-owned data files.", "derived from the active domain root."),
  dirSetting("domainDatabasesDir", "Directory for domain-owned database files.", "derived from the active domain root."),
  dirSetting("recordingsDir", "Directory for automation recordings.", "derived from server.storage.fluxiqDir and the storage layout."),
  dirSetting("policiesDir", "Directory for generated policy artifacts.", "derived from server.storage.fluxiqDir and the storage layout."),
  dirSetting("logsDir", "Directory for framework log files.", "<fluxiqDir>/logs."),
  dirSetting("tempDir", "Directory for temporary working files.", "<fluxiqDir>/tmp.")
]);
