import { createHash } from "node:crypto";

const covers = (prefix, file) => file === prefix || file.startsWith(`${prefix}/`);

export function auditedFiles(ctx, configuration) {
  const prefixes = ctx.CONFIG[configuration] ?? [];
  const testRoots = new Set(ctx.CONFIG.testRootDirNames ?? ["tests", "e2e"]);
  return ctx.scriptFiles.map(ctx.normalize)
    .filter((file) => prefixes.some((prefix) => covers(prefix, file)))
    .filter((file) => !ctx.isTestFile(file) && !file.split("/").some((part) => testRoots.has(part)));
}

function moduleSpecifier(ts, node) {
  const parent = node.parent;
  return ((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node)
    || (ts.isExternalModuleReference(parent))
    || (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent))
    || (ts.isCallExpression(parent) && parent.arguments[0] === node
      && (parent.expression.kind === ts.SyntaxKind.ImportKeyword
        || (ts.isIdentifier(parent.expression) && parent.expression.text === "require")));
}

function technicalLiteral(ts, node, toolKeys, humanOnly) {
  const parent = node.parent;
  if (!parent) return false;
  const toolKey = toolKeys && ts.isStringLiteralLike(node) && /^web\./u.test(node.text);
  if (ts.isLiteralTypeNode(parent) || (!toolKey && ((parent.name === node)
    || (ts.isElementAccessExpression(parent) && parent.argumentExpression === node)))) return true;
  const technicalKeys = new Set(["className", "class", "id", "style", "css", "selector", "role", "tagName"]);
  if (ts.isPropertyAssignment(parent) && parent.initializer === node
    && technicalKeys.has(parent.name.text) && !(toolKey && parent.name.text === "id")) return true;
  if (ts.isBinaryExpression(parent) && parent.right === node
    && ts.isPropertyAccessExpression(parent.left) && technicalKeys.has(parent.left.name.text)) return true;
  if (ts.isCallExpression(parent)) {
    const name = ts.isPropertyAccessExpression(parent.expression) ? parent.expression.name.text
      : ts.isIdentifier(parent.expression) ? parent.expression.text : "";
    if (parent.arguments[0] === node && ["querySelector", "querySelectorAll", "matches", "closest", "getAttribute", "setAttribute", "removeAttribute", "createElement", "createElementNS", "replaceSync", "insertRule"].includes(name)) return true;
    if (name === "setAttribute" && parent.arguments[1] === node
      && ts.isStringLiteralLike(parent.arguments[0]) && technicalKeys.has(parent.arguments[0].text)) return true;
    if (humanOnly && parent.arguments[0] === node
      && ["replace", "replaceAll", "split", "match", "includes", "startsWith", "endsWith", "indexOf", "RegExp"].includes(name)) return true;
  }
  if (humanOnly && ts.isNewExpression(parent) && ts.isIdentifier(parent.expression)
    && parent.expression.text === "RegExp" && parent.arguments?.[0] === node) return true;
  return false;
}

/** Cooked text catches Unicode escapes; whole templates retain literal context around substitutions. */
export function literalTexts(ctx, file, { toolKeys = false, humanOnly = false } = {}) {
  const { ts } = ctx;
  const source = ctx.parse(file);
  const found = [];
  const staticText = (node) => {
    if (ts.isStringLiteralLike(node)) return node.text;
    if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.PlusToken) return undefined;
    const left = staticText(node.left), right = staticText(node.right);
    return left === undefined || right === undefined ? undefined : left + right;
  };
  const visit = (node) => {
    let text;
    if (technicalLiteral(ts, node, toolKeys, humanOnly)) return;
    const joined = ts.isBinaryExpression(node) ? staticText(node) : undefined;
    if (joined !== undefined) text = joined;
    else if (ts.isTemplateExpression(node)) {
      text = node.head.text + node.templateSpans.map((span) => ` ${span.literal.text}`).join("");
    } else if (ts.isStringLiteralLike(node) && !moduleSpecifier(ts, node)) text = node.text;
    else if (ts.isJsxText(node)) text = node.text;
    if (text !== undefined) found.push({ text, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
    if (joined !== undefined) return;
    if (ts.isTemplateExpression(node)) {
      for (const span of node.templateSpans) visit(span.expression);
    } else ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** A line move preserves identity; a different literal requires a new intake decision. */
export function findingsOf(file, hits, remedy) {
  const grouped = new Map();
  for (const hit of hits) {
    const normalized = hit.text.replace(/\s+/gu, " ").trim();
    const digest = createHash("sha256").update(`${hit.category}\0${normalized}`).digest("hex");
    const key = `${file}::${digest}`;
    const existing = grouped.get(key);
    if (existing) existing.value += 1;
    else grouped.set(key, {
      key, value: 1, limit: 0, path: file, line: hit.line,
      message: `${hit.category}: ${JSON.stringify(normalized.slice(0, 180))}. ${remedy}`,
      severity: "fail", ratchet: true
    });
  }
  return [...grouped.values()];
}
