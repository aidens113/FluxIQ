import { readFile, rename, writeFile } from "node:fs/promises";
import type { ComputeExecutorRecord, ComputeExecutorRecordStore } from "./types.ts";

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

/** The executor's record as a JSON file in the state volume, replaced whole by rename so a crash never leaves half of it. */
export function computeExecutorFileStore(path: string): ComputeExecutorRecordStore {
  return {
    async read() {
      let text: string;
      try {
        text = await readFile(path, "utf8");
      } catch (error) {
        if (isMissing(error)) return { configuration: null, environments: [] };
        throw error;
      }
      return JSON.parse(text) as ComputeExecutorRecord;
    },
    async write(record) {
      const next = `${path}.next`;
      await writeFile(next, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
      await rename(next, path);
    }
  };
}
