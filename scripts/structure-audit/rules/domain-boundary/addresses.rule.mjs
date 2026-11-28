import { auditedFiles, findingsOf } from "./index.mjs";

export const id = "automation-address-parsing";
export const title = "Automation treats domain addresses as opaque values";

function calls(ctx, file) {
  const { ts } = ctx;
  const source = ctx.parse(file);
  const hits = [];
  const aliases = new Set(["URL"]);
  const property = (node) => ts.isPropertyAccessExpression(node) ? node.name.text
    : ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined;
  const base = (node) => ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) ? node.expression : undefined;
  const isURL = (node) => ts.isIdentifier(node) ? aliases.has(node.text)
    : property(node) === "URL" && ts.isIdentifier(base(node)) && base(node).text === "globalThis";
  // Static aliases and node:url imports should not be a spelling escape hatch.
  const collect = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)
      && ["url", "node:url"].includes(node.moduleSpecifier.text)) {
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) {
        if ((item.propertyName ?? item.name).text === "URL") aliases.add(item.name.text);
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isURL(node.initializer)) aliases.add(node.name.text);
    ts.forEachChild(node, collect);
  };
  collect(source);
  const visit = (node) => {
    if ((ts.isNewExpression(node) && isURL(node.expression))
      || (ts.isCallExpression(node) && ["canParse", "parse"].includes(property(node.expression))
        && base(node.expression) && isURL(base(node.expression)))) {
      hits.push({ text: node.getText(source), category: id, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

export function run(ctx) {
  const exceptions = ctx.CONFIG.automationAddressExceptions ?? [];
  return auditedFiles(ctx, "automationAddressPaths").filter((file) => !exceptions.some((entry) => entry.path === file && entry.reason?.trim()))
    .flatMap((file) => findingsOf(file, calls(ctx, file),
      "The domain computes address identity, scope and display words; automation consumes the resulting opaque values. Server/network owners validate their own endpoints."));
}

