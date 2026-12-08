import { randomBytes, randomUUID } from "node:crypto";
import type { SecretKeyHostProtection } from "../../custody/index.ts";
import type { ComputeMachineAccount, ComputeMachineProviders } from "../manager/index.ts";
import { ComputeRefusal } from "../model/index.ts";
import type {
  ComputeCloudAccount,
  ComputeCloudAccountStart,
  ComputeCloudAccountView,
  ComputePool,
  ComputePoolOwner,
  ComputeProviderKind
} from "../model/index.ts";
import type { ComputeFleetStore } from "../storage/index.ts";
import { computeSealedSecrets } from "./sealed-secrets.ts";

export type ComputeCloudAccountsOptions = {
  store: ComputeFleetStore;
  protection: SecretKeyHostProtection;
  /** Names the compute store in every sealing context. */
  storeId: string;
  providers: ComputeMachineProviders;
  /** The pools that use accounts, to refuse deleting one in use. */
  pools(): Promise<ComputePool[]>;
  /** cloud-ops' one-click template for a role trusting this install with `externalId`; null when the provider has none. */
  templateUrl?(provider: ComputeProviderKind, externalId: string): string | null;
  now(): number;
};

/**
 * The stored cloud account connections (I-CLOUD-ACCOUNT, panel half). A connection is a role this
 * install assumes with a random external id, or an access key sealed by the install keyring and never
 * returned by a read (B13). Only a verified connection is handed to a provider.
 */
export class ComputeCloudAccounts {
  constructor(private readonly options: ComputeCloudAccountsOptions) {}

  async list(scope: ComputePoolOwner): Promise<ComputeCloudAccountView[]> {
    return (await this.options.store.listCloudAccounts()).filter((account) => owned(account, scope)).map(view);
  }

  async start(scope: ComputePoolOwner, input: { provider: ComputeProviderKind; name: string; method: "role" | "access-key"; accessKey?: { id: string; secret: string } }): Promise<ComputeCloudAccountStart> {
    if (this.options.providers(input.provider) === null) throw new ComputeRefusal("invalid-request", "This server cannot create machines with that provider.");
    if (input.name.trim().length === 0) throw new ComputeRefusal("invalid-request", "Give the account a name.");
    if (input.method === "access-key" && (input.accessKey === undefined || input.accessKey.id.trim() === "" || input.accessKey.secret === "")) {
      throw new ComputeRefusal("invalid-request", "An access key needs its id and its secret.");
    }
    const cloudAccountId = `cloud-${randomUUID()}`;
    const externalId = randomBytes(24).toString("base64url");
    const sealedAccessKey = input.method === "access-key" && input.accessKey !== undefined
      ? await computeSealedSecrets.seal(this.options.protection, { storeId: this.options.storeId, recordId: recordId(cloudAccountId), plaintext: Buffer.from(JSON.stringify(input.accessKey), "utf8") })
      : null;
    const account: ComputeCloudAccount = {
      cloudAccountId,
      owner: scope,
      provider: input.provider,
      name: input.name.trim(),
      method: input.method,
      roleReference: null,
      externalId,
      sealedAccessKey,
      status: "pending",
      verifiedAtMs: null,
      lastError: null
    };
    await this.options.store.putCloudAccount(account);
    return { cloudAccountId, externalId, templateUrl: input.method === "role" ? this.options.templateUrl?.(input.provider, externalId) ?? null : null };
  }

  async verify(scope: ComputePoolOwner, cloudAccountId: string, input: { roleReference?: string }): Promise<ComputeCloudAccountView> {
    const account = await this.owned(scope, cloudAccountId);
    const roleReference = account.method === "role" ? input.roleReference?.trim() || account.roleReference : null;
    if (account.method === "role" && roleReference === null) throw new ComputeRefusal("invalid-request", "Paste the role the template created.");
    const provider = this.options.providers(account.provider);
    if (provider === null) throw new ComputeRefusal("invalid-request", "This server cannot create machines with that provider.");
    let next: ComputeCloudAccount = { ...account, roleReference };
    await this.options.store.putCloudAccount(next);
    try {
      await provider.verifyAccount({ cloudAccountId, provider: account.provider });
      next = { ...next, status: "verified", verifiedAtMs: this.options.now(), lastError: null };
    } catch (error) {
      next = { ...next, status: "failed", lastError: error instanceof Error ? error.message : String(error) };
    }
    await this.options.store.putCloudAccount(next);
    return view(next);
  }

  async delete(scope: ComputePoolOwner, cloudAccountId: string): Promise<void> {
    await this.owned(scope, cloudAccountId);
    if ((await this.options.pools()).some((pool) => pool.machines?.cloudAccountId === cloudAccountId)) {
      throw new ComputeRefusal("account-in-use", "A pool still creates machines in this account. Change or delete the pool first.");
    }
    await this.options.store.deleteCloudAccount(cloudAccountId);
  }

  /** The reference a provider call takes, only for a verified account. */
  async reference(cloudAccountId: string): Promise<ComputeMachineAccount | null> {
    const account = await this.options.store.getCloudAccount(cloudAccountId);
    return account === null || account.status !== "verified" ? null : { cloudAccountId, provider: account.provider };
  }

  /** For a provider adapter, inside its call only: the account's role, or its opened access key. Never logged. */
  async credentials(cloudAccountId: string): Promise<{ method: "role"; roleReference: string; externalId: string } | { method: "access-key"; id: string; secret: string } | null> {
    const account = await this.options.store.getCloudAccount(cloudAccountId);
    if (account === null) return null;
    if (account.method === "role") return account.roleReference === null ? null : { method: "role", roleReference: account.roleReference, externalId: account.externalId };
    if (account.sealedAccessKey === null) return null;
    const opened = await computeSealedSecrets.open(this.options.protection, { storeId: this.options.storeId, recordId: recordId(cloudAccountId), sealed: account.sealedAccessKey });
    try {
      const key = JSON.parse(opened.toString("utf8")) as { id: string; secret: string };
      return { method: "access-key", id: key.id, secret: key.secret };
    } finally {
      opened.fill(0);
    }
  }

  async owned(scope: ComputePoolOwner, cloudAccountId: string): Promise<ComputeCloudAccount> {
    const account = await this.options.store.getCloudAccount(cloudAccountId);
    if (account === null || !owned(account, scope)) throw new ComputeRefusal("not-found", "No such cloud account.");
    return account;
  }
}

function owned(account: ComputeCloudAccount, scope: ComputePoolOwner): boolean {
  return scope.kind === "install" ? account.owner.kind === "install" : account.owner.kind === "workspace" && account.owner.workspaceId === scope.workspaceId;
}

function view(account: ComputeCloudAccount): ComputeCloudAccountView {
  return {
    cloudAccountId: account.cloudAccountId,
    owner: account.owner,
    provider: account.provider,
    name: account.name,
    method: account.method,
    roleReference: account.roleReference,
    externalId: account.externalId,
    status: account.status,
    verifiedAtMs: account.verifiedAtMs,
    lastError: account.lastError,
    hasAccessKey: account.sealedAccessKey !== null
  };
}

function recordId(cloudAccountId: string): string {
  return `cloud-account:${cloudAccountId}`;
}
