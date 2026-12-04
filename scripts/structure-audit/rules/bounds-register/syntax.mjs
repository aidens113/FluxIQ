// Syntax helpers the bound scan shares: what a numeric constant expression is,
// the literal value of one, names, and where a node sits.

const ARITHMETIC = new Set();

function arithmeticFor(ts) {
  if (ARITHMETIC.size > 0) return ARITHMETIC;
  const K = ts.SyntaxKind;
  for (const kind of [K.PlusToken, K.MinusToken, K.AsteriskToken, K.SlashToken, K.PercentToken, K.AsteriskAsteriskToken,
    K.LessThanLessThanToken, K.GreaterThanGreaterThanToken, K.GreaterThanGreaterThanGreaterThanToken]) ARITHMETIC.add(kind);
  return ARITHMETIC;
}

const unwrap = (ts, node) => (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
  || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node) ? unwrap(ts, node.expression) : node);

export { unwrap };

// A numeric constant expression: literals, names, property accesses,
// parentheses, `as`/`satisfies`, unary +/-, arithmetic and shifts, with at
// least one numeric literal somewhere in it. Returns { ok, literal }.
function inspect(ts, node) {
  const K = ts.SyntaxKind;
  if (ts.isNumericLiteral(node)) return { ok: true, literal: true };
  if (ts.isIdentifier(node)) return { ok: true, literal: false };
  if (ts.isPropertyAccessExpression(node)) return { ok: inspect(ts, node.expression).ok, literal: false };
  const inner = unwrap(ts, node);
  if (inner !== node) return inspect(ts, inner);
  if (ts.isPrefixUnaryExpression(node) && (node.operator === K.PlusToken || node.operator === K.MinusToken)) return inspect(ts, node.operand);
  if (ts.isBinaryExpression(node) && arithmeticFor(ts).has(node.operatorToken.kind)) {
    const left = inspect(ts, node.left);
    const right = inspect(ts, node.right);
    return { ok: left.ok && right.ok, literal: left.literal || right.literal };
  }
  return { ok: false, literal: false };
}

export function isNumeric(ts, node) {
  if (!node) return false;
  const found = inspect(ts, node);
  return found.ok && found.literal;
}

/** The value of an expression made only of numeric literals, or null. */
export function literalValue(ts, node) {
  const K = ts.SyntaxKind;
  const inner = unwrap(ts, node);
  if (ts.isNumericLiteral(inner)) return Number(inner.text);
  if (ts.isPrefixUnaryExpression(inner) && (inner.operator === K.MinusToken || inner.operator === K.PlusToken)) {
    const value = literalValue(ts, inner.operand);
    return value === null ? null : (inner.operator === K.MinusToken ? -value : value);
  }
  if (ts.isBinaryExpression(inner) && arithmeticFor(ts).has(inner.operatorToken.kind)) {
    const left = literalValue(ts, inner.left);
    const right = literalValue(ts, inner.right);
    if (left === null || right === null) return null;
    const op = inner.operatorToken.kind;
    if (op === K.PlusToken) return left + right;
    if (op === K.MinusToken) return left - right;
    if (op === K.AsteriskToken) return left * right;
    if (op === K.SlashToken) return left / right;
    if (op === K.AsteriskAsteriskToken) return left ** right;
    return null;
  }
  return null;
}

const UNBOUNDED_MEMBERS = new Set(["MAX_SAFE_INTEGER", "MAX_VALUE", "POSITIVE_INFINITY"]);

/** `Infinity`, `Number.MAX_SAFE_INTEGER`, `Number.MAX_VALUE`, `Number.POSITIVE_INFINITY`. */
export function isUnbounded(ts, node) {
  const inner = unwrap(ts, node);
  if (ts.isIdentifier(inner)) return inner.text === "Infinity";
  return ts.isPropertyAccessExpression(inner) && ts.isIdentifier(inner.expression) && inner.expression.text === "Number" && UNBOUNDED_MEMBERS.has(inner.name.text);
}

export function nameText(ts, name) {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name)
    || ts.isNoSubstitutionTemplateLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return null;
}

export function classNameOf(ts, node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isClassDeclaration(current) || ts.isClassExpression(current)) return current.name?.text ?? "<anonymous>";
  }
  return "<anonymous>";
}

/** The nearest named function around a node: stable under line moves. */
export function enclosingName(ts, node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isFunctionDeclaration(current) && current.name) return current.name.text;
    if (ts.isMethodDeclaration(current) || ts.isGetAccessorDeclaration(current) || ts.isSetAccessorDeclaration(current)) {
      const name = nameText(ts, current.name);
      if (name) return ts.isClassLike(current.parent) ? `${classNameOf(ts, current)}.${name}` : name;
    }
    if (ts.isConstructorDeclaration(current)) return `${classNameOf(ts, current)}.constructor`;
    if (ts.isArrowFunction(current) || ts.isFunctionExpression(current)) {
      const parent = current.parent;
      if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
      if (ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) {
        const name = nameText(ts, parent.name);
        if (name) return ts.isPropertyDeclaration(parent) ? `${classNameOf(ts, parent)}.${name}` : name;
      }
      if (ts.isFunctionExpression(current) && current.name) return current.name.text;
    }
  }
  return "<module>";
}

/** Whether the node sits inside JSX (a display, not data). */
export function insideJsx(ts, node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isJsxAttribute(current) || ts.isJsxElement(current) || ts.isJsxSelfClosingElement(current) || ts.isJsxFragment(current)) return true;
    if (ts.isFunctionLike(current) && !ts.isArrowFunction(current)) return false;
  }
  return false;
}
