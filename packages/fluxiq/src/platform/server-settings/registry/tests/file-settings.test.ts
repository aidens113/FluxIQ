import { SETTINGS_REGISTRY, nestSettingsValues } from "@fluxiq/contracts/settings";
import { describe, expect, it } from "vitest";
import { parseServerSettingsFile } from "../../file/index.ts";
import { SERVER_FILE_REGISTRY, SERVER_FILE_SETTINGS, SERVER_SETTINGS_REGISTRY } from "../index.ts";

/** A good value for each setting a file may hold, unlike its default. */
const VALUES: Record<string, unknown> = {
  retries: 5, judge: "always", budgetUsd: 2, model: "claude-haiku-5-5", mode: "explore", timeoutMs: 60_000, humanness: 20, recordings: false, offlineEngine: false,
  budgetCeilingUsd: 3, startingHumanness: 10, prompts: { "explorer.role.rows": { mode: "default" } }, judgeCriteria: ["Every row has a price."], tools: {},
  "models.explore": "claude-sonnet-5-5", "models.judge": "claude-sonnet-5-5", "models.repair": "claude-sonnet-5-5",
  "deadlines.llmCallMs": 30_000, "deadlines.judgeMs": 30_000, "deadlines.personWaitMs": 60_000, "deadlines.modelSilence.baseMs": 2_000, "deadlines.modelSilence.capMs": 30_000,
  "retryWaits.backoffMs": [100, 200], "retryWaits.perNodeMs": 10_000, "retryWaits.perRunMs": 100_000, "pace.minStepGapMs": 500, "assistant.allowanceUsd": 1,
  "permissions.askAtStart": "always", "server.signup": "open", "server.profile": "self-hosted", "server.modelProvidersEnabled": false, "server.gatewayTrace": true,
  "server.llmStepLogDir": "/tmp/fluxiq-steps",
  "server.publicOrigin": "https://app.example.org", "server.trustProxy": true, "server.drainSeconds": 12, "server.setupCodeFile": "/run/fluxiq/setup-code", "server.logFormat": "json",
  "server.gateway.enabled": false, "server.gateway.host": "0.0.0.0", "server.gateway.port": 5000, "server.gateway.path": "/gw",
  "server.gateway.publicUrl": "wss://app.example.org/gw", "server.gateway.allowedOrigins": ["https://a.example", "https://b.example"],
  "server.gateway.limits.maxFrameBytes": 1024, "server.gateway.limits.helloDeadlineMs": 5_000, "server.gateway.limits.messagesPerSecond": 25,
  "server.gateway.limits.messageBurst": 100, "server.gateway.limits.pendingPairingsPerAddress": 3, "server.gateway.limits.pendingPairingsTotal": 500,
  "server.storage.rootDir": "/srv/fluxiq", "server.storage.fluxiqDir": ".state", "server.storage.dataDir": "var/data", "server.storage.databasesDir": "var/db",
  "server.storage.inputsDir": "var/inputs", "server.storage.outputsDir": "var/outputs", "server.storage.streamsDir": "var/streams",
  "server.storage.domainsDir": "var/domains", "server.storage.domainProgramsDir": "dom/programs", "server.storage.domainInputsDir": "dom/inputs",
  "server.storage.domainOutputsDir": "dom/outputs", "server.storage.domainConfigsDir": "dom/configs", "server.storage.domainDataDir": "dom/data",
  "server.storage.domainDatabasesDir": "dom/db", "server.storage.recordingsDir": "var/recordings", "server.storage.policiesDir": "var/policies",
  "server.storage.logsDir": "var/logs", "server.storage.tempDir": "var/tmp",
  "server.workspaces.primaryId": "workspace-acme", "server.workspaces.idleMs": 120_000, "server.workspaces.cacheMax": 8,
  "server.email.sender": "none", "server.email.from": "accounts@example.org", "server.email.apiKeyFile": "/run/secrets/email-key",
  "server.email.smtpUsername": "mailer", "server.email.smtpPasswordFile": "/run/secrets/smtp-secret", "server.email.smtpCaFile": "/run/certs/relay-ca.pem",
  "server.provisioning.tokenFile": "/run/secrets/provisioning-token", "server.provisioning.listen": "127.0.0.1:4780",
  "server.provisioning.allowedCidrs": ["127.0.0.1/32", "10.0.0.0/8"],
  "server.environments.driver": "docker", "server.environments.clientDomain": "custom-domain",
  "server.environments.docker.project": "fluxiq-prod", "server.environments.docker.image": "fluxiq/runner:1.0.0", "server.environments.docker.network": "fluxiq_runners",
  "server.environments.runner.authorityFile": "/run/certs/runner-ca.pem", "server.environments.runner.resolveTo": "127.0.0.1",
  "server.environments.runner.memory": "2g", "server.environments.runner.cpus": "2", "server.environments.runner.pids": 256, "server.environments.runner.stopSeconds": 30,
  "server.compute.channel.port": 4790,
  "server.compute.environment.memoryBytes": 2_147_483_648, "server.compute.environment.cpus": 2, "server.compute.environment.diskBytes": 4_294_967_296,
  "server.compute.release.manifestFile": "/etc/fluxiq/compute-release.json",
  "server.compute.pools": [
    { kind: "enrolled", poolId: "in-house", name: "In-house servers", tenancy: "shared", hostReserve: { memoryBytes: 1024, cpus: 0.5, diskBytes: 0 }, allowPrivateRanges: [] },
    { kind: "provisioned", poolId: "cloud", name: "Cloud", tenancy: "one-workspace-per-host", hostReserve: { memoryBytes: 1024, cpus: 1, diskBytes: 0 }, allowPrivateRanges: ["10.0.0.0/8"], min: 0, max: 4, headroom: 1, quietPeriodMinutes: 10, machines: { provider: "aws", cloudAccountId: "account-1", region: "us-east-1", machineType: "m7i.large", diskBytes: 1024, whenUnneeded: "stop" } }
  ],
  "compute.enrolmentTokenMinutes": 30, "compute.hostCredentialMinutes": 10, "compute.offlineAfterSeconds": 45,
  "compute.defaultHostReserve": { memoryBytes: 2048, cpus: 1 }, "compute.defaultHeadroom": 2, "compute.defaultQuietPeriodMinutes": 20
};

describe("the settings a settings file may hold", () => {
  it("are every registered setting the server layer sets, but the pointers to records", () => {
    expect(SERVER_FILE_SETTINGS.map(({ key }) => key).sort()).toEqual(SERVER_FILE_REGISTRY.filter(({ layers, record }) => layers.includes("server") && record === undefined).map(({ key }) => key).sort());
    expect(Object.keys(VALUES).sort()).toEqual(SERVER_FILE_SETTINGS.map(({ key }) => key).sort());
  });

  it("are each accepted", () => {
    for (const { key } of SERVER_FILE_SETTINGS) {
      const file = parseServerSettingsFile(JSON.stringify({ version: 1, settings: nestSettingsValues({ [key]: VALUES[key] }) }), "fluxiq.settings.json");
      expect(file.layer.values).toEqual({ [key]: VALUES[key] });
    }
  });

  it("are accepted together", () => {
    const file = parseServerSettingsFile(JSON.stringify({ version: 1, settings: nestSettingsValues(VALUES) }), "fluxiq.settings.json");
    expect(file.count).toBe(SERVER_FILE_SETTINGS.length);
    expect(file.layer.values).toEqual(VALUES);
  });
});

describe("the server's own settings", () => {
  it("are of kind server, set by Core's default and the file only, under server.*, and share no key with the contracts' registry", () => {
    const contracts = new Set(SETTINGS_REGISTRY.map(({ key }) => key));
    for (const definition of SERVER_SETTINGS_REGISTRY) {
      expect(definition).toMatchObject({ kind: "server", layers: ["default", "server"], carrier: "none" });
      expect(definition.key).toMatch(/^server\./u);
      expect(contracts.has(definition.key)).toBe(false);
      if (definition.default !== undefined) expect(definition.schema.safeParse(definition.default).success).toBe(true);
    }
  });
});
