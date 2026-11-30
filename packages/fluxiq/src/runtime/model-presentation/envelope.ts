import { modelPresentationBudget } from "./budget.ts";
import type { ModelPresentationCoverage, ModelPresentationMode, ModelPresentationNode, ModelPresentationRefusal } from "./types.ts";

export type ModelPresentationHead = { handle: string; kind: "records" | "value"; mode: ModelPresentationMode; pointer: string; node: ModelPresentationNode };

const FIELD: Record<ModelPresentationMode, string> = { json: "json", records: "records", structure: "children" };

function head(presentation: string, value: ModelPresentationHead): string {
  const node = `{"type":${JSON.stringify(value.node.type)}${value.node.count === undefined ? "" : `,"count":${value.node.count}`},"canonicalBytes":${value.node.canonicalBytes}}`;
  return `{"presentation":"${presentation}","handle":${JSON.stringify(value.handle)},"kind":"${value.kind}","mode":"${value.mode}","pointer":${JSON.stringify(value.pointer)},"node":${node}`;
}

function estimate(tokens: number, allowance: number, minimum?: number): string {
  return `"estimate":{"method":"${modelPresentationBudget.method}","estimated":true,"tokens":${tokens},"allowanceTokens":${allowance}${minimum === undefined ? "" : `,"minimumTokens":${minimum}`}}`;
}

/** The exact response texts. Key order is fixed; data in the payload is canonical JSON. */
export const modelPresentationEnvelope = {
  /** The payload's empty form: the json mode's empty string, or an empty list. */
  empty(mode: ModelPresentationMode): string {
    return mode === "json" ? "\"\"" : "[]";
  },
  shown(value: ModelPresentationHead, coverage: ModelPresentationCoverage, complete: boolean, next: string | null, tokens: number, allowance: number, payload: string): string {
    const range = `{"unit":"${coverage.unit}","startIndex":${coverage.startIndex},"endIndexExclusive":${coverage.endIndexExclusive},"total":${coverage.total}}`;
    return `${head("shown", value)},"coverage":${range},"complete":${complete},"next":${next === null ? "null" : JSON.stringify(next)},${estimate(tokens, allowance)},"${FIELD[value.mode]}":${payload}}`;
  },
  overflow(value: ModelPresentationHead, tokens: number, allowance: number, minimum: number): string {
    return `${head("overflow", value)},"complete":false,"next":null,${estimate(tokens, allowance, minimum)}}`;
  },
  refused(reason: ModelPresentationRefusal): string {
    return `{"presentation":"refused","reason":"${reason}"}`;
  },
  /** Compose a text that states its own estimate: repeat until the stated figure equals the estimate of the text. */
  settle(compose: (tokens: number) => string): { text: string; bytes: number; tokens: number } {
    let tokens = 0;
    for (;;) {
      const text = compose(tokens);
      const bytes = modelPresentationBudget.utf8(text);
      const estimated = modelPresentationBudget.tokens(bytes);
      if (estimated <= tokens) return { text, bytes, tokens };
      tokens = estimated;
    }
  }
};
