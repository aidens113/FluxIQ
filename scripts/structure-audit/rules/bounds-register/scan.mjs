// Finds the fixed numeric bounds in one parsed script file. The bounds-register
// rule (./bounds-register.rule.mjs) explains what is counted and why; this file is
// only the syntax walk, kept apart so the rule reads as policy.

const BOUND_WORDS = new Set([
  "max", "maximum", "min", "minimum", "limit", "retained", "remembered", "keep", "kept", "most",
  "cap", "capped", "bound", "budget", "ceiling", "allowance", "truncate", "cutoff"
]);

// The words a name is spelled with, split the way web-vocabulary splits them:
// camel and acronym boundaries become breaks, as does anything not a letter or a
// digit. `CAPTURE_X` is `capture x`; `DOMAIN` is the one word `domain`.
export function wordsOf(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .flatMap((part) => (part ? [part.toLowerCase()] : []));
}

const isBoundWord = (word) => BOUND_WORDS.has(word)
  || (word.endsWith("es") && BOUND_WORDS.has(word.slice(0, -2)))
  || (word.endsWith("s") && BOUND_WORDS.has(word.slice(0, -1)));

export const isBoundName = (name) => typeof name === "string" && wordsOf(name).some(isBoundWord);

// A numeric constant expression: literals, names, property accesses,
// parentheses, `as`/`satisfies`, unary +/-, arithmetic and shifts, with at
// least one numeric literal somewhere in it. Returns { ok, literal }.
function inspect(ts, node) {
  const K = ts.SyntaxKind;
  if (ts.isNumericLiteral(node)) return { ok: true, literal: true };
  if (ts.isIdentifier(node)) return { ok: true, literal: false };
  if (ts.isPropertyAccessExpression(node)) return { ok: inspect(ts, node.expression).ok, literal: false };
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
    || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node)) return inspect(ts, node.expression);
  if (ts.isPrefixUnaryExpression(node) && (node.operator === K.PlusToken || node.operator === K.MinusToken)) return inspect(ts, node.operand);
  if (ts.isBinaryExpression(node) && ARITHMETIC.has(node.operatorToken.kind)) {
    const left = inspect(ts, node.left);
    const right = inspect(ts, node.right);
    return { ok: left.ok && right.ok, literal: left.literal || right.literal };
  }
  return { ok: false, literal: false };
}

const ARITHMETIC = new Set();
function arithmeticFor(ts) {
  if (ARITHMETIC.size === 0) {
    const K = ts.SyntaxKind;
    for (const kind of [K.PlusToken, K.MinusToken, K.AsteriskToken, K.SlashToken, K.PercentToken, K.AsteriskAsteriskToken,
      K.LessThanLessThanToken, K.GreaterThanGreaterThanToken, K.GreaterThanGreaterThanGreaterThanToken]) ARITHMETIC.add(kind);
  }
}

function isNumeric(ts, node) {
  if (!node) return false;
  arithmeticFor(ts);
  const found = inspect(ts, node);
  return found.ok && found.literal;
}

function nameText(ts, name) {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name)
    || ts.isNoSubstitutionTemplateLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return null;
}

function classNameOf(ts, node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isClassDeclaration(current) || ts.isClassExpression(current)) return current.name?.text ?? "<anonymous>";
  }
  return "<anonymous>";
}

// The name a fallback stands in for: `maxSteps` of `options.maxSteps ?? 250`.
function readName(ts, node) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return nameText(ts, node.name);
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)) return readName(ts, node.expression);
  return null;
}

// Where an object-literal property sits: inside a JSX attribute, and the
// nearest enclosing const or class property with the path down to it.
function placement(ts, property, ownName) {
  const path = [ownName ?? "[computed]"];
  let jsx = false;
  let anchor = null;
  let settled = false;
  let child = property.parent;
  for (let node = child.parent; node; child = node, node = node.parent) {
    if (ts.isJsxAttribute(node)) jsx = true;
    if (settled) continue;
    if (ts.isPropertyAssignment(node)) path.unshift(nameText(ts, node.name) ?? "[computed]");
    else if (ts.isArrayLiteralExpression(node)) path.unshift(String(node.elements.indexOf(child)));
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      settled = true;
      if (isBoundName(node.name.text)) anchor = node.name.text;
    } else if (ts.isPropertyDeclaration(node)) {
      settled = true;
      const name = nameText(ts, node.name);
      if (isBoundName(name)) anchor = `${classNameOf(ts, node)}.${name}`;
    }
  }
  return { jsx, anchor, path };
}

const FALLBACKS = (ts) => [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken];

/** The bounds in one file: [{ line, key, form }], one per key, at its first line. */
export function scanBounds(ts, sourceFile) {
  const byKey = new Map();
  const add = (node, key, form) => {
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    const known = byKey.get(key);
    if (!known || line < known.line) byKey.set(key, { line, key, form });
  };
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && isBoundName(node.name.text) && isNumeric(ts, node.initializer)) {
      add(node, node.name.text, "a");
    } else if (ts.isPropertyDeclaration(node)) {
      const name = nameText(ts, node.name);
      if (isBoundName(name) && isNumeric(ts, node.initializer)) add(node, `${classNameOf(ts, node)}.${name}`, "b");
    } else if (ts.isPropertyAssignment(node) && isNumeric(ts, node.initializer)) {
      const own = nameText(ts, node.name);
      const where = placement(ts, node, own);
      if (!where.jsx && where.anchor) add(node, `${where.anchor}.${where.path.join(".")}`, "c");
      else if (!where.jsx && isBoundName(own)) add(node, own, "c");
    } else if (ts.isParameter(node) && ts.isIdentifier(node.name) && isBoundName(node.name.text) && isNumeric(ts, node.initializer)) {
      add(node, node.name.text, "d");
    } else if (ts.isBindingElement(node) && node.initializer && isNumeric(ts, node.initializer)) {
      const name = [nameText(ts, node.propertyName), ts.isIdentifier(node.name) ? node.name.text : null].find(isBoundName);
      if (name) add(node, name, "d");
    } else if (ts.isBinaryExpression(node) && FALLBACKS(ts).includes(node.operatorToken.kind) && isNumeric(ts, node.right) && node.right.getText(sourceFile) !== "0") {
      const name = readName(ts, node.left);
      if (isBoundName(name)) add(node, name, "e");
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return [...byKey.values()].sort((a, b) => a.line - b.line);
}
