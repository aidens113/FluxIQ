import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CommerceUsagePoolOwner } from "fluxiq/platform";

/** A running interval that no stopped change has closed yet. Its id is the transition that opened it. */
export type OpenRunningInterval = {
  transitionId: string;
  environmentId: string;
  accountId: string;
  workspaceId: string;
  startMs: number;
  poolId: string | null;
  poolOwner: CommerceUsagePoolOwner;
};

/** What the recorder keeps between passes and restarts. */
export type RunningRecorderState = { cursor: string | null; open: Record<string, OpenRunningInterval> };

const FILE = "running-recorder.json";

/**
 * The recorder's durable cursor and open intervals, one small file in the
 * usage ledger's folder, replaced whole through a temporary file so a crash
 * leaves the old state or the new, never half. One recorder per folder.
 */
export function createRunningRecorderState(dir: string): { load(): Promise<RunningRecorderState>; save(state: RunningRecorderState): Promise<void> } {
  const file = path.join(dir, FILE);
  return {
    async load() {
      let text: string;
      try {
        text = await readFile(file, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return { cursor: null, open: {} };
        throw error;
      }
      return JSON.parse(text) as RunningRecorderState;
    },
    async save(state) {
      await mkdir(dir, { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(state), "utf8");
      await rename(temporary, file);
    }
  };
}
