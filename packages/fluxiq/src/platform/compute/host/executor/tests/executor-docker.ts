import { FakeDocker } from "../../../../environments/docker/tests/fake-docker.ts";
import type { DockerCommandResult, DockerCommandRunner, DockerLineAnswer } from "../../../../environments/index.ts";

/**
 * The environments' fake `docker`, plus what the executor adds: `version`, `pull` and the
 * environment networks. Every call is kept, so a test reads exactly what reached Docker.
 */
export class ExecutorDocker implements DockerCommandRunner {
  readonly inner = new FakeDocker();
  readonly calls: string[][] = [];
  readonly networks = new Map<string, string[]>();
  readonly pulled: string[] = [];
  serverVersion = "27.3.1";

  async run(args: readonly string[]): Promise<DockerCommandResult> {
    const [command, sub, ...rest] = args;
    if (command === "version") {
      this.calls.push([...args]);
      return { code: 0, stdout: `${this.serverVersion}\n`, stderr: "" };
    }
    if (command === "pull") {
      this.calls.push([...args]);
      this.pulled.push(sub ?? "");
      return { code: 0, stdout: "", stderr: "" };
    }
    if (command === "network") {
      this.calls.push([...args]);
      const name = rest[rest.length - 1] ?? "";
      if (sub === "inspect") return this.networks.has(name) ? { code: 0, stdout: "[]", stderr: "" } : { code: 1, stdout: "", stderr: "No such network" };
      if (sub === "create") {
        this.networks.set(name, rest);
        return { code: 0, stdout: name, stderr: "" };
      }
      if (sub === "rm") {
        for (const network of rest) this.networks.delete(network);
        return { code: 0, stdout: "", stderr: "" };
      }
      if (sub === "ls") return { code: 0, stdout: [...this.networks.keys()].join("\n"), stderr: "" };
    }
    const result = await this.inner.run(args);
    this.calls.push([...args]);
    return result;
  }

  async converse(args: readonly string[], answer: DockerLineAnswer): Promise<DockerCommandResult> {
    this.calls.push([...args]);
    return this.inner.converse(args, answer);
  }
}
