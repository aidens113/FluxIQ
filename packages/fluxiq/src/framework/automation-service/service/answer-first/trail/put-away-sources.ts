// The original adapter inputs kept beside a trail's entries and its journal's findings
// (`runtime/result-verification/judge-evidence/retry.ts`), for the trail's time out of memory (t1131 B-11).
//
// They are kept by which object they stand beside, and a trail read back from its sealed file is made of new objects.
// So each goes into that same file, with where its object lies in what is written, and is put back beside the object
// that lies there when the file is read. They are written as the structured copy they were taken as, exactly, and one
// several objects share is one again. Nothing here is written anywhere but the sealed file its caller writes.

import { deserialize, serialize } from "node:v8";
import { AutomationStudioJudgeEvidenceRetry } from "../../../../../runtime/result-verification/judge-evidence/index.ts";

type Path = (string | number)[];
type PutAway = { sources: object[]; at: [path: Path, source: number][] };

export const automationStudioAnswerFirstPutAwaySources = {
  /** What is kept beside the objects of `value`, as text for the file `value` is written to; nothing where none is. */
  of(value: unknown): string | undefined {
    const put: PutAway = { sources: [], at: [] };
    const path: Path = [];
    const visit = (node: unknown): void => {
      if (node === null || typeof node !== "object") return;
      const source = AutomationStudioJudgeEvidenceRetry.held(node);
      if (source !== undefined) {
        const known = put.sources.indexOf(source);
        put.at.push([[...path], known >= 0 ? known : put.sources.push(source) - 1]);
      }
      for (const [key, member] of Array.isArray(node) ? node.entries() : Object.entries(node)) {
        path.push(key);
        visit(member);
        path.pop();
      }
    };
    visit(value);
    return put.at.length === 0 ? undefined : serialize(put).toString("base64");
  },

  /** Puts back beside the objects of `value`, as it was read from its file, what `of` gave when it was written. */
  give(value: unknown, text: string | undefined): void {
    if (text === undefined) return;
    const put = deserialize(Buffer.from(text, "base64")) as PutAway;
    for (const [path, source] of put.at) {
      let node: unknown = value;
      for (const key of path) node = node !== null && typeof node === "object" && Object.hasOwn(node, key) ? (node as Record<string | number, unknown>)[key] : undefined;
      if (node !== null && typeof node === "object") AutomationStudioJudgeEvidenceRetry.restore(node, put.sources[source]);
    }
  }
};
