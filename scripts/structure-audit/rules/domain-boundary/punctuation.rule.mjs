import { auditedFiles, findingsOf, literalTexts } from "./index.mjs";

export const id = "human-wording-em-dash";
export const title = "Person-facing wording uses plain punctuation";

export function run(ctx) {
  return auditedFiles(ctx, "humanWordingPaths").flatMap((file) => findingsOf(file,
    literalTexts(ctx, file, { humanOnly: true }).filter(({ text }) => text.includes("\u2014"))
      .map((hit) => ({ ...hit, category: id })),
    "Use a comma, colon, full stop or parentheses in person-facing words."));
}

