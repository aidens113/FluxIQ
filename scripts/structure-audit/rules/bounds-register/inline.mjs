// The inline forms of a bound: a number written where it cuts, with no name.
// Each returns { key, form } for a node it recognizes, or null. Keys are
// `<enclosing function>:<what>:<n>`, stable under line moves.
//
//   f  .slice(0, n)  .slice(-n)  .slice(n)  with a literal n above 1, on a value
//      that is kept or returned, or put in a span of a template literal (a message)
//   g  .splice(...) with a literal above 1 (a trim)
//   h  Math.min(x, n) with a literal n above 1
//   i  .length > n, .length >= n, .size > n with a literal n above 1 that guards
//      a drop, a throw, a break or (inside a loop) a return

import { enclosingName, insideJsx, literalValue, unwrap } from "./syntax.mjs";

const FORMAT_CALLS = new Set(["digest", "toISOString", "toUTCString", "toLocaleString", "toLocaleDateString", "toLocaleTimeString", "randomUUID", "toFixed", "toPrecision", "padStart", "padEnd"]);
const FORMAT_WORDS = new Set(["hash", "digest", "hex", "sha", "uuid", "guid", "checksum", "iso", "etag"]);

const calleeName = (ts, call) => (ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : ts.isIdentifier(call.expression) ? call.expression.text : null);

function wordsIn(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).map((part) => part.toLowerCase());
}

// A slice directly on a hash, hex, ISO date, `toString(radix)` or uuid result
// shortens a string being formatted, not data kept: not a bound.
function isFormatting(ts, receiver) {
  const node = unwrap(ts, receiver);
  if (ts.isCallExpression(node)) {
    const name = calleeName(ts, node);
    if (FORMAT_CALLS.has(name)) return true;
    if (name === "toString") return node.arguments.length > 0;
    return false;
  }
  const own = ts.isIdentifier(node) ? node.text : ts.isPropertyAccessExpression(node) ? node.name.text : null;
  return own !== null && wordsIn(own).some((word) => FORMAT_WORDS.has(word));
}

const LOG_CALLS = new Set(["log", "warn", "error", "info", "debug", "trace", "String", "Error", "TypeError", "RangeError"]);

// Whether a value ends up kept or returned, not only shown in a string.
function isKept(ts, node) {
  let top = node;
  for (;;) {
    const parent = top.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === top) top = parent;
    else if (ts.isElementAccessExpression(parent) && parent.expression === top) top = parent;
    else if (ts.isCallExpression(parent) && parent.expression === top) top = parent;
    else if (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isNonNullExpression(parent) || ts.isSatisfiesExpression(parent)) top = parent;
    else if (ts.isConditionalExpression(parent) && parent.condition !== top) top = parent;
    else if (ts.isBinaryExpression(parent) && (parent.operatorToken.kind === ts.SyntaxKind.BarBarToken || parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)) top = parent;
    else if (ts.isAwaitExpression(parent) || ts.isSpreadElement(parent)) top = parent;
    else break;
  }
  const parent = top.parent;
  if (ts.isReturnStatement(parent) || ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isShorthandPropertyAssignment(parent)
    || ts.isArrayLiteralExpression(parent) || ts.isYieldExpression(parent) || ts.isPropertyDeclaration(parent)) return true;
  // A span of a template literal: words cut inside a message a person or a model reads (t1131 finding 16).
  if (ts.isTemplateSpan(parent)) return true;
  if (ts.isArrowFunction(parent) && parent.body === top) return true;
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === top) return true;
  if (ts.isCallExpression(parent) && parent.arguments.includes(top)) return !LOG_CALLS.has(calleeName(ts, parent));
  if (ts.isNewExpression(parent) && parent.arguments?.includes(top)) return true;
  return false;
}

export function sliceForm(ts, node) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== "slice") return null;
  if (insideJsx(ts, node) || isFormatting(ts, node.expression.expression)) return null;
  const [first, second] = node.arguments;
  if (!first) return null;
  const firstValue = literalValue(ts, first);
  const secondValue = second ? literalValue(ts, second) : null;
  let what = null;
  if (second && firstValue !== null && firstValue >= 0 && firstValue <= 1 && secondValue !== null && secondValue > 1) what = `slice:${secondValue}`;
  else if (!second && firstValue !== null && firstValue < -1) what = `slice:${firstValue}`;
  else if (!second && firstValue !== null && firstValue > 1) what = `slice:from:${firstValue}`;
  if (what === null || !isKept(ts, node)) return null;
  return { key: `${enclosingName(ts, node)}:${what}`, form: "f" };
}

// The first numeric literal in an argument: `a.length - 50` holds 50.
function firstLiteral(ts, node) {
  if (ts.isNumericLiteral(node)) return Number(node.text);
  let found = null;
  ts.forEachChild(node, (child) => {
    if (found === null) found = firstLiteral(ts, child);
  });
  return found;
}

export function spliceForm(ts, node) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== "splice" || insideJsx(ts, node)) return null;
  for (const argument of node.arguments.slice(0, 2)) {
    const value = firstLiteral(ts, argument);
    if (value !== null && Math.abs(value) > 1) return { key: `${enclosingName(ts, node)}:splice:${value}`, form: "g" };
  }
  return null;
}

export function minForm(ts, node) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || insideJsx(ts, node)) return null;
  if (node.expression.name.text !== "min" || !ts.isIdentifier(node.expression.expression) || node.expression.expression.text !== "Math") return null;
  for (const argument of node.arguments) {
    const value = literalValue(ts, argument);
    if (value !== null && value > 1) return { key: `${enclosingName(ts, node)}:min:${value}`, form: "h" };
  }
  return null;
}

const DROPPING = new Set(["shift", "pop", "splice", "delete", "clear", "slice"]);

function hasEnding(ts, statement) {
  let found = false;
  const walk = (node) => {
    if (found || ts.isFunctionLike(node)) return;
    if (ts.isThrowStatement(node) || ts.isBreakStatement(node) || ts.isContinueStatement(node) || ts.isDeleteExpression(node)) found = true;
    else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && DROPPING.has(node.expression.name.text)) found = true;
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left) && node.left.name.text === "length") found = true;
    else ts.forEachChild(node, walk);
  };
  walk(statement);
  return found;
}

function hasReturn(ts, statement) {
  let found = false;
  const walk = (node) => {
    if (found || ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node)) found = true;
    else ts.forEachChild(node, walk);
  };
  walk(statement);
  return found;
}

const inLoop = (ts, node) => {
  for (let current = node.parent; current && !ts.isFunctionLike(current); current = current.parent) {
    if (ts.isForStatement(current) || ts.isForOfStatement(current) || ts.isForInStatement(current) || ts.isWhileStatement(current) || ts.isDoStatement(current)) return true;
  }
  return false;
};

// The statement a comparison is the condition of: its `if`, `while` or `do`.
function guarded(ts, node) {
  let child = node;
  for (let parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isIfStatement(parent) && parent.expression === child) return parent.thenStatement;
    if ((ts.isWhileStatement(parent) || ts.isDoStatement(parent)) && parent.expression === child) return parent.statement;
    if (ts.isParenthesizedExpression(parent) || ts.isPrefixUnaryExpression(parent)) continue;
    if (ts.isBinaryExpression(parent) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(parent.operatorToken.kind)) continue;
    return null;
  }
  return null;
}

const COUNTED = new Set(["length", "size"]);

export function overForm(ts, node) {
  if (!ts.isBinaryExpression(node) || insideJsx(ts, node)) return null;
  const K = ts.SyntaxKind;
  const kind = node.operatorToken.kind;
  const forward = kind === K.GreaterThanToken || kind === K.GreaterThanEqualsToken;
  const backward = kind === K.LessThanToken || kind === K.LessThanEqualsToken;
  if (!forward && !backward) return null;
  const measured = forward ? node.left : node.right;
  const limit = forward ? node.right : node.left;
  const inner = unwrap(ts, measured);
  if (!ts.isPropertyAccessExpression(inner) || !COUNTED.has(inner.name.text)) return null;
  const value = literalValue(ts, limit);
  if (value === null || value <= 1) return null;
  const body = guarded(ts, node);
  if (!body) return null;
  if (!hasEnding(ts, body) && !(inLoop(ts, node) && hasReturn(ts, body))) return null;
  return { key: `${enclosingName(ts, node)}:${inner.name.text}:${value}`, form: "i" };
}

export const INLINE_FORMS = [sliceForm, spliceForm, minForm, overForm];
