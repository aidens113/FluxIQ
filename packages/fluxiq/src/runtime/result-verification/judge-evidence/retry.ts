import type { AutomationStudioJudgeEvidenceProjector } from "../../llm/harness-options/index.ts";
import { automationStudioJudgeEvidenceFinding, type AutomationStudioJudgeEvidenceFinding } from "./finding.ts";
import { automationStudioProjectJudgeEvidence } from "./project.ts";

type Input = Parameters<AutomationStudioJudgeEvidenceProjector>[0];
type Options = { projectJudgeEvidence?: AutomationStudioJudgeEvidenceProjector | undefined; deniedEvidenceKeys: readonly string[] | undefined };
type Source = { input: Input; recovered?: AutomationStudioJudgeEvidenceFinding };

/**
 * Exact original adapter inputs live only in memory, beside the object they were taken for. A durable/shown finding is never
 * a replacement input. Where their holder is put out of memory for a while, sealed so that this process alone reads it back,
 * they go with it (`held`, `restore`; `framework/.../answer-first/trail/put-away-sources.ts`).
 */
export class AutomationStudioJudgeEvidenceRetry {
  private static readonly sources = new WeakMap<object, Source>();

  static remember(step: object, input: Input): void {
    try { this.sources.set(step, { input: structuredClone(input) }); }
    catch { /* best-effort: An input that cannot be copied supplies no retry authority; the evidence gap remains. */ }
  }

  static carry(from: object, to: object): void {
    const source = this.sources.get(from);
    if (source !== undefined) this.sources.set(to, source);
  }

  /** What is kept beside `holder`, for the one that puts `holder` out of memory to keep with it; nothing where nothing is. */
  static held(holder: object): object | undefined {
    return this.sources.get(holder);
  }

  /** Puts back beside `holder` what `held` gave of the object it was read back as. Anything else is not taken. */
  static restore(holder: object, held: unknown): void {
    if (isSource(held)) this.sources.set(holder, held);
  }

  static finding(step: object, prior: AutomationStudioJudgeEvidenceFinding, options: Options): AutomationStudioJudgeEvidenceFinding {
    if (Object.hasOwn(options, "judgeEvidenceVersion") && (options as { judgeEvidenceVersion?: unknown }).judgeEvidenceVersion !== 1) return prior;
    const source = this.sources.get(step);
    if (source?.recovered !== undefined) {
      const read = automationStudioJudgeEvidenceFinding(source.recovered, options.deniedEvidenceKeys);
      return read.ok ? read.finding : prior;
    }
    if (source === undefined || prior.missing.length === 0) return prior;
    const projected = automationStudioProjectJudgeEvidence(source.input, options.projectJudgeEvidence, options.deniedEvidenceKeys);
    if (projected.missing.length > 0 || projected.role === undefined) return prior;
    const recovered: AutomationStudioJudgeEvidenceFinding = { version: 1, ...projected, history: [...(prior.history ?? []), { codes: [...prior.missing], by: "original-source" }] };
    source.recovered = recovered;
    return recovered;
  }
}

function isSource(value: unknown): value is Source {
  const input = value !== null && typeof value === "object" ? (value as Partial<Source>).input : undefined;
  return input !== null && typeof input === "object" && typeof input.source === "string";
}
