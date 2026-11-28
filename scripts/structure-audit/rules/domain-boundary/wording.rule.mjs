import { auditedFiles, findingsOf, literalTexts } from "./index.mjs";

export const id = "web-domain-wording";
export const title = "Model and activity words do not teach Core the web domain";

// A bare page, button, table or tab belongs to ordinary UI pagination/rendering too.
// These phrases instead describe the automated website, or bind a specific web tool.
const WEB_WORDS = /\b(?:web\.[a-z_][\w.]*|website(?:s)?|web\s+page(?:s)?|cookie\s+(?:banner|consent)|consent\s+banner|(?:the|this|current|next|new|first|last|another|each|every|same)\s+(?:web\s+)?page|(?:the|this|current|real|same|another)\s+site|page\s+(?:to\s+finish\s+loading|loads?|navigation)|(?:infinite\s+scroll|pager|xpath|iframe))\b/iu;

export function run(ctx) {
  return auditedFiles(ctx, "domainWordingPaths").flatMap((file) => findingsOf(file,
    literalTexts(ctx, file, { toolKeys: true }).filter(({ text }) => WEB_WORDS.test(text)
      && !/^(?:next|previous|first|last)\s+page$/iu.test(text.trim()))
      .map((hit) => ({ ...hit, category: id })),
    "Take the automated target's words/tool labels from the domain port; Core renders them opaquely."));
}

