// Per-provider circuit breaker with closed/open/half_open transitions and exponential backoff.

import type { ModelProviderId, ModelRouterCircuitBreakerStatus } from "@fluxiq/contracts/platform";

export type ProviderCircuitBreakersOptions = {
  failureThreshold?: number | undefined;
  openSeconds?: number | undefined;
  maxOpenSeconds?: number | undefined;
  now?: (() => number) | undefined;
};

type BreakerEntry = {
  failures: number;
  openCount: number;
  openUntilMs: number | null;
  halfOpenInFlight: boolean;
};

export class ProviderCircuitBreakers {
  private readonly failureThreshold: number;
  private readonly openSeconds: number;
  private readonly maxOpenSeconds: number;
  private readonly now: () => number;
  private readonly entries = new Map<ModelProviderId, BreakerEntry>();

  constructor(options: ProviderCircuitBreakersOptions = {}) {
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 5);
    this.openSeconds = Math.max(1, options.openSeconds ?? 30);
    this.maxOpenSeconds = Math.max(this.openSeconds, options.maxOpenSeconds ?? 900);
    this.now = options.now ?? (() => Date.now());
  }

  private getOrCreate(provider: ModelProviderId): BreakerEntry {
    let entry = this.entries.get(provider);
    if (!entry) {
      entry = { failures: 0, openCount: 0, openUntilMs: null, halfOpenInFlight: false };
      this.entries.set(provider, entry);
    }
    return entry;
  }

  private openDurationMs(openCount: number): number {
    const exponent = Math.min(Math.max(0, openCount - 1), 10);
    return Math.min(this.maxOpenSeconds, this.openSeconds * 2 ** exponent) * 1_000;
  }

  getStatus(provider: ModelProviderId): ModelRouterCircuitBreakerStatus {
    const entry = this.entries.get(provider);
    if (!entry) return { provider, state: "closed", failures: 0, openUntilMs: null };
    const ts = this.now();
    if (entry.openUntilMs !== null) {
      return {
        provider,
        state: ts < entry.openUntilMs ? "open" : "half_open",
        failures: entry.failures,
        openUntilMs: entry.openUntilMs
      };
    }
    return { provider, state: "closed", failures: entry.failures, openUntilMs: null };
  }

  canAttempt(provider: ModelProviderId): boolean {
    const entry = this.entries.get(provider);
    if (!entry || entry.openUntilMs === null) return true;
    const ts = this.now();
    if (ts < entry.openUntilMs) return false;
    if (entry.halfOpenInFlight) return false;
    entry.halfOpenInFlight = true;
    return true;
  }

  recordSuccess(provider: ModelProviderId): ModelRouterCircuitBreakerStatus {
    const entry = this.entries.get(provider);
    if (entry) {
      entry.failures = 0;
      entry.openCount = 0;
      entry.openUntilMs = null;
      entry.halfOpenInFlight = false;
    }
    return this.getStatus(provider);
  }

  recordFailure(provider: ModelProviderId): ModelRouterCircuitBreakerStatus {
    const entry = this.getOrCreate(provider);
    const ts = this.now();
    if (entry.openUntilMs !== null && ts >= entry.openUntilMs) {
      entry.failures += 1;
      entry.openCount += 1;
      entry.halfOpenInFlight = false;
      entry.openUntilMs = ts + this.openDurationMs(entry.openCount);
      return this.getStatus(provider);
    }
    entry.failures += 1;
    entry.halfOpenInFlight = false;
    if (entry.failures >= this.failureThreshold) {
      entry.openCount += 1;
      entry.openUntilMs = ts + this.openDurationMs(entry.openCount);
    }
    return this.getStatus(provider);
  }

  getAll(): ModelRouterCircuitBreakerStatus[] {
    const out: ModelRouterCircuitBreakerStatus[] = [];
    for (const provider of this.entries.keys()) {
      out.push(this.getStatus(provider));
    }
    return out.sort((a, b) => a.provider.localeCompare(b.provider));
  }

  reset(provider: ModelProviderId): void {
    this.entries.delete(provider);
  }

  resetAll(): void {
    this.entries.clear();
  }
}
