import { VmProviderError } from "./provider-error.ts";
import type { VmClock } from "./types.ts";

/** The longest single wait between two attempts, as a multiple of the first. */
const LONGEST_WAIT_FACTOR = 32;

/**
 * How the `vm` driver talks to a provider that throttles and lags: a call the
 * provider throttled, or failed on its side, is repeated after a growing wait
 * (every call the driver makes is safe to repeat: a create carries its client
 * token); a change is waited for until a describe shows it. Both stop at the
 * step's deadline and report what they last saw, never an empty answer.
 */
export class VmProviderCalls {
  private readonly clock: VmClock;
  private readonly settleMs: number;
  private readonly pollMs: number;

  constructor(clock: VmClock, settleMs: number, pollMs: number) {
    this.clock = clock;
    this.settleMs = settleMs;
    this.pollMs = pollMs;
  }

  /** Runs `call`, repeating it while the provider throttles it or fails on its side, until the step's deadline. */
  async call<T>(step: string, call: () => Promise<T>): Promise<T> {
    const deadline = this.clock.now() + this.settleMs;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await call();
      } catch (error) {
        if (!(error instanceof VmProviderError) || (error.code !== "throttled" && error.code !== "transient")) throw error;
        const wait = this.pollMs * Math.min(2 ** attempt, LONGEST_WAIT_FACTOR);
        if (this.clock.now() + wait > deadline) {
          throw new Error(`${step} did not get through within ${this.seconds(this.settleMs)}: the provider kept answering ${error.providerCode}.`, { cause: error });
        }
        await this.clock.sleep(wait);
      }
    }
  }

  /**
   * Looks with `probe` until it answers something, waiting between looks,
   * for at most `withinMs` (the step's deadline by default). `last` describes
   * what the final look saw, for the failure's message.
   */
  async settle<T>(step: string, probe: () => Promise<T | undefined>, last: () => string, withinMs = this.settleMs): Promise<T> {
    const found = await this.poll(probe, withinMs);
    if (found === undefined) throw new Error(`${step} did not happen within ${this.seconds(withinMs)}; ${last()}.`);
    return found;
  }

  /** Looks with `probe` until it answers something, for at most `withinMs`; undefined when the time ran out first. */
  async poll<T>(probe: () => Promise<T | undefined>, withinMs: number): Promise<T | undefined> {
    const deadline = this.clock.now() + withinMs;
    for (;;) {
      const found = await probe();
      if (found !== undefined) return found;
      if (this.clock.now() + this.pollMs > deadline) return undefined;
      await this.clock.sleep(this.pollMs);
    }
  }

  private seconds(milliseconds: number): string {
    return `${Math.round(milliseconds / 100) / 10} s`;
  }
}
