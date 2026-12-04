// Finds the fixed numeric bounds in one parsed script file. The bounds-register
// rule (./bounds-register.rule.mjs) explains what is counted and why; this file
// is only the syntax walk, kept apart so the rule reads as policy.

import { boundWordsOf, hasBaseWord, isBoundName, wordsOf } from "./words.mjs";
import { INLINE_FORMS } from "./inline.mjs";
import { classNameOf, isNumeric, isUnbounded, literalValue, nameText, unwrap } from "./syntax.mjs";

export { isBoundName, wordsOf };

// The name a fallback stands in for: `maxSteps` of `options.maxSteps ?? 250`.
function readName(ts, node) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return nameText(ts, node.name);
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)) return readName(ts, node.expression);
  return null;
}

// Where an object-literal property sits: inside a JSX attribute, and the
// nearest enclosing const or class property with the path down to it.
function placement(ts, property, ownName, options) {
  const path = [ownName ?? "[computed]"];
  let jsx = false;
  let anchor = null;
  let anchorName = null;
  let settled = false;
  let child = property.parent;
  for (let node = child.parent; node; child = node, node = node.parent) {
    if (ts.isJsxAttribute(node)) jsx = true;
    if (settled) continue;
    if (ts.isPropertyAssignment(node)) path.unshift(nameText(ts, node.name) ?? "[computed]");
    else if (ts.isArrayLiteralExpression(node)) path.unshift(String(node.elements.indexOf(child)));
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      settled = true;
      if (isBoundName(node.name.text, options)) {
        anchor = node.name.text;
        anchorName = node.name.text;
      }
    } else if (ts.isPropertyDeclaration(node)) {
      settled = true;
      const name = nameText(ts, node.name);
      if (isBoundName(name, options)) {
        anchor = `${classNameOf(ts, node)}.${name}`;
        anchorName = name;
      }
    }
  }
  return { jsx, anchor, anchorName, path };
}

const FALLBACKS = (ts) => [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken];

// A function whose whole body returns one numeric literal.
function returnedLiteral(ts, node) {
  if (!node.body) return false;
  if (!ts.isBlock(node.body)) return literalValue(ts, node.body) !== null && ts.isNumericLiteral(unwrap(ts, node.body));
  const [only] = node.body.statements;
  return node.body.statements.length === 1 && only !== undefined && ts.isReturnStatement(only) && only.expression !== undefined && ts.isNumericLiteral(unwrap(ts, only.expression));
}

function functionName(ts, node) {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node)) {
    const name = nameText(ts, node.name);
    return name !== null && ts.isClassLike(node.parent) ? `${classNameOf(ts, node)}.${name}` : name;
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
    if (ts.isPropertyAssignment(parent)) return nameText(ts, parent.name);
    if (ts.isPropertyDeclaration(parent)) {
      const name = nameText(ts, parent.name);
      return name === null ? null : `${classNameOf(ts, parent)}.${name}`;
    }
  }
  return null;
}

/**
 * The bounds in one file: [{ line, key, form, words }], one per key, at its
 * first line. `options.extra` narrows the extra word list (the measurement).
 */
export function scanBounds(ts, sourceFile, options = {}) {
  const byKey = new Map();
  const wordOptions = (constant) => ({ constant: constant && !options.withoutConstantWords, extra: options.extra });
  const bound = (name, constant) => isBoundName(name, wordOptions(constant));
  const wordsFor = (name, constant) => boundWordsOf(name, wordOptions(constant));
  const add = (node, key, form, words = []) => {
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    const known = byKey.get(key);
    if (!known || line < known.line) byKey.set(key, { line, key, form, words });
  };
  // A value given to a bound name: a number is a bound, an unbounded stand-in is
  // a stand-in for "no count".
  // A counter starts at 0 or 1: under a name of the newer vocabulary only, that
  // is a counter and not a bound.
  const counter = (value, name) => {
    const start = literalValue(ts, value);
    return start !== null && Math.abs(start) <= 1 && !hasBaseWord(name);
  };
  const give = (at, value, key, words, numericForm, name) => {
    if (isNumeric(ts, value)) {
      if (!counter(value, name)) add(at, key, numericForm, words);
    } else if (value && isUnbounded(ts, value)) add(at, key, "k", words);
  };
  // An object literal is read as a whole only under a name that says it limits;
  // `const page = { ... }` or `const steps = { ... }` is ordinary data.
  const placed = (node) => placement(ts, node, nameText(ts, node.name), { constant: false, extra: new Set() });
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && bound(node.name.text, true)) {
      give(node, node.initializer, node.name.text, wordsFor(node.name.text, true), "a", node.name.text);
    } else if (ts.isPropertyDeclaration(node)) {
      const name = nameText(ts, node.name);
      if (bound(name, true)) give(node, node.initializer, `${classNameOf(ts, node)}.${name}`, wordsFor(name, true), "b", name);
    } else if (ts.isPropertyAssignment(node) && (isNumeric(ts, node.initializer) || isUnbounded(ts, node.initializer))) {
      const own = nameText(ts, node.name);
      const where = placed(node);
      const anchorWords = where.anchor ? boundWordsOf(where.anchorName, { extra: new Set() }) : [];
      if (!where.jsx && where.anchor) give(node, node.initializer, `${where.anchor}.${where.path.join(".")}`, anchorWords, "c", where.anchorName);
      else if (!where.jsx && bound(own, false)) give(node, node.initializer, own, wordsFor(own, false), "c", own);
    } else if (ts.isParameter(node) && ts.isIdentifier(node.name) && bound(node.name.text, false)) {
      give(node, node.initializer, node.name.text, wordsFor(node.name.text, false), "d", node.name.text);
    } else if (ts.isBindingElement(node) && node.initializer && (isNumeric(ts, node.initializer) || isUnbounded(ts, node.initializer))) {
      const name = [nameText(ts, node.propertyName), ts.isIdentifier(node.name) ? node.name.text : null].find((one) => bound(one, false));
      if (name) give(node, node.initializer, name, wordsFor(name, false), "d", name);
    } else if (ts.isBinaryExpression(node) && FALLBACKS(ts).includes(node.operatorToken.kind) && node.right.getText(sourceFile) !== "0") {
      const name = readName(ts, node.left);
      if (bound(name, false)) give(node, node.right, name, wordsFor(name, false), "e", name);
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isUnbounded(ts, node.right)) {
      const name = readName(ts, node.left);
      if (bound(name, false)) add(node, name, "k", wordsFor(name, false));
    }
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isGetAccessorDeclaration(node)) && returnedLiteral(ts, node)) {
      const name = functionName(ts, node);
      if (name !== null && bound(name.split(".").pop(), true)) add(node, `${name}()`, "j", wordsFor(name.split(".").pop(), true));
    }
    for (const form of INLINE_FORMS) {
      const found = form(ts, node);
      if (found) add(node, found.key, found.form, []);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return [...byKey.values()].sort((a, b) => a.line - b.line);
}
