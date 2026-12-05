// Mechanical guard (WE-7 / t1144 / t1155): Core automates any environment and must not teach a model web-domain words.
// Placed under runtime/llm/provider-task/tests/ because runtime/llm/tests/ is already at the 25-file structure-audit limit.
// Scans non-test TypeScript source files under runtime/llm, runtime/answer-first, and
// framework/automation-service/service/answer-first for model-facing prose strings containing web vocabulary.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const SCAN_DIRS = [
  "runtime/llm",
  "runtime/answer-first",
  "framework/automation-service/service/answer-first"
] as const;

const FORBIDDEN_WEB_WORDS = /\b(?:pages?|sites?|websites?|web\s*pages?|browsers?|tabs?|urls?|dom|selectors?|click(?:s|ed|ing)?|scroll(?:s|ed|ing)?|html|links?|hyperlinks?|pagers?|iframes?|xpath)\b/iu;

const BOOK_PAGE_EXAMPLE = 'a request for a library\'s books of at most 300 pages, read by the condition pages atMost 300, is covered by one quote of "at most 300 pages"';
const SCOPE_SITES_FILES = new Set([
  "framework/automation-service/service/answer-first/caller/replay-scope.ts",
  "framework/automation-service/service/answer-first/caller/scope-gate.ts"
]);

type Violation = { file: string; line: number; word: string; excerpt: string };

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "tests" || entry.name === "__snapshots__") continue;
      walkSourceFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

function isModuleSpecifier(node: ts.Node): boolean {
  const parent = node.parent;
  if (!parent) return false;
  return ((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node)
    || ts.isExternalModuleReference(parent)
    || (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent));
}

function isDeveloperErrorArgument(node: ts.Node): boolean {
  let current: ts.Node | undefined = node;
  while (current?.parent) {
    const parent: ts.Node = current.parent;
    if (ts.isNewExpression(parent) && ts.isIdentifier(parent.expression) && parent.expression.text.endsWith("Error") && parent.arguments?.includes(current as ts.Expression)) {
      return true;
    }
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      current = parent;
      continue;
    }
    break;
  }
  return false;
}

function isNonProseContext(node: ts.Node): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isLiteralTypeNode(parent)) return true;
  if ("name" in parent && parent.name === node) return true;
  if (ts.isElementAccessExpression(parent) && parent.argumentExpression === node) return true;
  if (ts.isCaseClause(parent) && parent.expression === node) return true;
  if (ts.isBinaryExpression(parent) && [
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken
  ].includes(parent.operatorToken.kind)) return true;
  if (isDeveloperErrorArgument(node)) return true;
  return false;
}

function staticConcatText(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.PlusToken) return undefined;
  const left = staticConcatText(node.left);
  const right = staticConcatText(node.right);
  return left === undefined || right === undefined ? undefined : left + right;
}

function stripAllowedPhrases(relFile: string, text: string): string {
  let cleaned = text.replace(/\bscope\.sites\b/gu, "scope._");
  if (relFile === "runtime/llm/diagnosis-instructions.ts") {
    cleaned = cleaned.replace(BOOK_PAGE_EXAMPLE, "");
  }
  if (SCOPE_SITES_FILES.has(relFile)) {
    cleaned = cleaned
      .replace(/\bthe sites this task may use\b/gu, "the _ this task may use")
      .replace(/\bon those sites\b/gu, "on those _");
  }
  return cleaned;
}

function findWebWordsInSource(relFile: string, sourceText: string): Violation[] {
  const source = ts.createSourceFile(relFile, sourceText, ts.ScriptTarget.Latest, true);
  const violations: Violation[] = [];
  const visit = (node: ts.Node): void => {
    if (isNonProseContext(node)) return;
    const joined = ts.isBinaryExpression(node) ? staticConcatText(node) : undefined;
    let text: string | undefined;
    if (joined !== undefined) text = joined;
    else if (ts.isTemplateExpression(node)) text = node.head.text + node.templateSpans.map((span) => `_${span.literal.text}`).join("");
    else if (ts.isStringLiteralLike(node) && !isModuleSpecifier(node)) text = node.text;

    if (text !== undefined && /\s/u.test(text.trim())) {
      const checked = stripAllowedPhrases(relFile, text);
      const match = FORBIDDEN_WEB_WORDS.exec(checked);
      if (match) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        violations.push({
          file: relFile,
          line,
          word: match[0],
          excerpt: text.replace(/\s+/gu, " ").trim().slice(0, 140)
        });
      }
    }

    if (joined !== undefined) return;
    if (ts.isTemplateExpression(node)) {
      for (const span of node.templateSpans) visit(span.expression);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

describe("Core model-facing prose stays environment-neutral (WE-7)", () => {
  it("detects web-domain words in prose strings and templates while ignoring identifiers and developer errors", () => {
    const clean = `
      type Kind = "page" | "pager";
      export function check(k: Kind, n: number) {
        if (k === "page") throw new Error("Invalid result page provenance.");
        return \`\${n} parts across the environment\`;
      }
    `;
    expect(findWebWordsInSource("runtime/llm/example.ts", clean)).toEqual([]);

    const dirty = `
      export const note = "Click the link on this page to scroll the browser tab.";
      export const count = (n: number) => \`\${n} pages\`;
    `;
    const hits = findWebWordsInSource("runtime/llm/example.ts", dirty);
    expect(hits.map((hit) => hit.word.toLowerCase())).toEqual(["click", "pages"]);
  });

  it("finds no web-domain words across runtime/llm, runtime/answer-first, and answer-first service prose", () => {
    const violations: Violation[] = [];
    for (const dir of SCAN_DIRS) {
      for (const file of walkSourceFiles(path.join(SRC_ROOT, dir))) {
        const relFile = path.relative(SRC_ROOT, file).replace(/\\/gu, "/");
        violations.push(...findWebWordsInSource(relFile, fs.readFileSync(file, "utf8")));
      }
    }
    expect(violations).toEqual([]);
  });
});
