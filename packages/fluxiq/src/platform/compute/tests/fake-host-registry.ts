import type { ComputeEnrolResult, ComputeEnrolmentToken, ComputeHost, ComputeHostActivity, ComputeHostCredential, ComputeHostRegistry } from "../model/index.ts";

/**
 * The store port in memory, for channel and credential tests. Each method runs to completion before
 * the next starts (one queue), as the SQLite store's `BEGIN IMMEDIATE` transactions do, so a test of
 * two concurrent enrolments measures the same atomicity.
 */
export class FakeHostRegistry implements ComputeHostRegistry {
  readonly tokens = new Map<string, ComputeEnrolmentToken>();
  readonly hosts = new Map<string, ComputeHost>();
  readonly credentials = new Map<string, ComputeHostCredential>();
  readonly nonces = new Map<string, number>();
  readonly activity: ComputeHostActivity[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  private atomic<T>(work: () => T): Promise<T> {
    const run = this.queue.then(() => new Promise<T>((resolve) => setImmediate(() => resolve(work()))));
    this.queue = run.catch(() => undefined);
    return run;
  }

  createToken(token: ComputeEnrolmentToken): Promise<void> {
    return this.atomic(() => {
      this.tokens.set(token.tokenId, structuredClone(token));
    });
  }

  listTokens(filter: { poolId?: string; workspaceId?: string | null }): Promise<ComputeEnrolmentToken[]> {
    return this.atomic(() => [...this.tokens.values()].filter((token) => (filter.poolId === undefined || token.poolId === filter.poolId) && (filter.workspaceId === undefined || token.workspaceId === filter.workspaceId)).map((token) => structuredClone(token)));
  }

  revokeToken(tokenId: string, atMs: number): Promise<boolean> {
    return this.atomic(() => {
      const token = this.tokens.get(tokenId);
      if (token === undefined || token.revokedAtMs !== null) return false;
      token.revokedAtMs = atMs;
      return true;
    });
  }

  enrolHost(input: { tokenDigest: string; nowMs: number; host: Omit<ComputeHost, "poolId" | "tokenId"> }): Promise<ComputeEnrolResult> {
    return this.atomic((): ComputeEnrolResult => {
      const token = [...this.tokens.values()].find((candidate) => candidate.digest === input.tokenDigest);
      if (token === undefined || token.revokedAtMs !== null || token.expiresAtMs <= input.nowMs || token.usesLeft < 1) return { ok: false, reason: "token-invalid" };
      token.usesLeft -= 1;
      const host: ComputeHost = { ...structuredClone(input.host), poolId: token.poolId, tokenId: token.tokenId };
      this.hosts.set(host.hostId, host);
      return { ok: true, host: structuredClone(host) };
    });
  }

  getHost(hostId: string): Promise<ComputeHost | null> {
    return this.atomic(() => {
      const host = this.hosts.get(hostId);
      return host === undefined ? null : structuredClone(host);
    });
  }

  listHosts(filter: { poolId?: string } = {}): Promise<ComputeHost[]> {
    return this.atomic(() => [...this.hosts.values()].filter((host) => filter.poolId === undefined || host.poolId === filter.poolId).map((host) => structuredClone(host)));
  }

  updateHost(hostId: string, change: Partial<Omit<ComputeHost, "hostId" | "publicKey" | "installId" | "revokedAtMs">>): Promise<ComputeHost | null> {
    return this.atomic(() => {
      const host = this.hosts.get(hostId);
      if (host === undefined) return null;
      Object.assign(host, structuredClone(change));
      return structuredClone(host);
    });
  }

  revokeHost(hostId: string, atMs: number): Promise<boolean> {
    return this.atomic(() => {
      const host = this.hosts.get(hostId);
      if (host === undefined || host.revokedAtMs !== null) return false;
      host.revokedAtMs = atMs;
      for (const credential of this.credentials.values()) if (credential.hostId === hostId) credential.revokedAtMs = atMs;
      return true;
    });
  }

  consumeNonce(nonce: string, expiresAtMs: number, nowMs: number): Promise<boolean> {
    return this.atomic(() => {
      const used = this.nonces.get(nonce);
      if (used !== undefined && used > nowMs) return false;
      this.nonces.set(nonce, expiresAtMs);
      return true;
    });
  }

  advanceCredential(input: { expectedCounter: number; credential: ComputeHostCredential }): Promise<boolean> {
    return this.atomic(() => {
      const host = this.hosts.get(input.credential.hostId);
      if (host === undefined || host.revokedAtMs !== null || host.credentialCounter !== input.expectedCounter) return false;
      host.credentialCounter = input.credential.counter;
      this.credentials.set(input.credential.digest, structuredClone(input.credential));
      return true;
    });
  }

  findCredential(digest: string): Promise<ComputeHostCredential | null> {
    return this.atomic(() => {
      const credential = this.credentials.get(digest);
      return credential === undefined ? null : structuredClone(credential);
    });
  }

  recordActivity(entry: ComputeHostActivity): Promise<void> {
    return this.atomic(() => {
      this.activity.push(structuredClone(entry));
    });
  }

  listActivity(hostId: string, page: { beforeMs?: number; limit: number }): Promise<ComputeHostActivity[]> {
    return this.atomic(() => this.activity.filter((entry) => entry.hostId === hostId && (page.beforeMs === undefined || entry.atMs < page.beforeMs)).slice(0, page.limit));
  }
}
