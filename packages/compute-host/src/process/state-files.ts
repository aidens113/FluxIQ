import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ComputeAgentState, ComputeExecutorSettings, ComputeHostFacts } from "fluxiq/platform";

/**
 * The files in a host's state volumes. The agent's volume holds its key (0600, never leaving the
 * volume), its state and the facts measured at join; the executor's holds its settings. Nothing but
 * the key is a secret, and no file ever holds a token or a credential.
 */
export class ComputeHostStateFiles {
  constructor(private readonly directory: string) {}

  private file(name: string): string {
    return path.join(this.directory, name);
  }

  async readKeyPem(): Promise<string> {
    return readFile(this.file("host.key"), "utf8");
  }

  async writeKeyPem(pem: string): Promise<void> {
    await writeFile(this.file("host.key"), pem, { mode: 0o600 });
    await chmod(this.file("host.key"), 0o600);
  }

  async forgetKey(): Promise<void> {
    await rm(this.file("host.key"), { force: true });
  }

  async readAgentState(): Promise<ComputeAgentState> {
    return JSON.parse(await readFile(this.file("state.json"), "utf8")) as ComputeAgentState;
  }

  async writeAgentState(state: ComputeAgentState): Promise<void> {
    await this.writeJson("state.json", state);
  }

  async readFacts(): Promise<ComputeHostFacts> {
    return JSON.parse(await readFile(this.file("facts.json"), "utf8")) as ComputeHostFacts;
  }

  async writeFacts(facts: ComputeHostFacts): Promise<void> {
    await this.writeJson("facts.json", facts);
  }

  async readExecutorSettings(): Promise<Omit<ComputeExecutorSettings, "totals">> {
    return JSON.parse(await readFile(this.file("settings.json"), "utf8")) as Omit<ComputeExecutorSettings, "totals">;
  }

  async writeExecutorSettings(settings: Omit<ComputeExecutorSettings, "totals">): Promise<void> {
    await this.writeJson("settings.json", settings);
  }

  private async writeJson(name: string, value: unknown): Promise<void> {
    await writeFile(this.file(name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  }
}
