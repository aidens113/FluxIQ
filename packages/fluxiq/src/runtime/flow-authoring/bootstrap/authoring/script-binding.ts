// A value a model wrote as a binding, read as the state binding it names.
//
// Split out of `./assemble.ts`, which reads a step's lines and a part's
// outputs through it; nothing else does. What each form stores is said on
// `automationStudioScriptBinding` below.
//
// **A binding inside a list or an object (t738).** Write Records takes its rows
// as a list of objects whose values are earlier steps' outputs (office
// `run-mvgf04kw-310fc169`: values read one by one, saved as one row). The line
// is JSON, so the whole value does not start with `$` and was read as text
// holding the binding's words. Each string inside it that is a binding is now
// read exactly as a whole line would be, and refused the same way; the executor
// resolves a binding at any depth (`nodes/parameter-bindings.ts`), and every
// check of a plan's bindings reads them at any depth too (`./draft-bindings.ts`,
// `./assemble-draft.ts`).
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { AUTOMATION_NODE_OUTPUT_REFERENCE_ROOT, isAutomationNodeParameterStateBinding, type AutomationNodeParameter } from "../../../../framework/automation-service/nodes/index.ts";
import { AUTOMATION_STUDIO_FLOW_DRAFT_INPUT_NAME, AUTOMATION_STUDIO_FLOW_DRAFT_ROW_FIELD } from "../../draft/index.ts";
import { AUTOMATION_STUDIO_FLOW_SCRIPT_ROW_INPUT, scriptStatementQuoted } from "../script-statements/index.ts";
import { authoringNestedValue, authoringParameterValue } from "./values.ts";

/** What a value written as a binding can name: this block's labelled steps by node key, whether a label is another block's, and a part's inputs. */
export type AuthoringScriptBindingScope = {
  labelKeys: ReadonlyMap<string, string>;
  elsewhere(label: string): boolean;
  /** In a part: the inputs it declares, which are all `$input` may name there, with no test value needed (C1: nothing else crosses in). */
  partInputs?: ReadonlySet<string> | undefined;
};

/** A row's field, as the draft's own `{"$row": ...}` form names it (`../../flow-draft/binding-forms.ts`). */
const ROW_FORM = /^\$row\.(.*)$/u;
/** The whole row a pass is on, which a step hands to a part that takes it (`../script-statements/called-parts.ts`). */
const WHOLE_ROW = "$row";
/** A Flow input with the value the build tests it with, as the draft's `{"$input": ..., "test": ...}` form names one. */
const INPUT_FORM = /^\$input\.([^\s=]*)\s*(?:=\s*([\s\S]*))?$/u;
/** An earlier step's output: `$step.<label>.<output>[.<field>]`. */
const STEP_FORM = /^\$step\.(.+)$/u;
const OUTPUT_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u;
/** How deep a written list or object is searched for a binding, as deep as the executor resolves one. */
const MAXIMUM_DEPTH = 16;
/** An object's key written bare, `{plan: ...}`, in a list or object that is otherwise JSON. */
const BARE_KEY = /([{,]\s*)([A-Za-z_][A-Za-z0-9_-]*)\s*:/gu;
/** A `$step` or `$row` binding written bare as a value, `[{plan: $step.plan.value}]`. */
const BARE_BINDING = /([:[,]\s*)(\$(?:step|row)\.[A-Za-z0-9_.-]+)(?=\s*[,}\]])/gu;
/** The name a pass's row goes by in run state, so no input may take it. */
const ROW_NAME = "item";

/**
 * A written value read as the binding it names, the reason it cannot be one,
 * or nothing when it names none.
 *
 * Each form stores exactly what the drafted path stores for the same intent,
 * so the plan is the same graph either way and the one checker reads both
 * (`./draft-bindings.ts`, `./assemble-draft.ts`):
 *
 *   `$row`                       `{"$state":{"path":"item"}}`, the whole row a pass is on
 *   `$row.<field>`               `{"$state":{"path":"item.<field>"}}`, the field of the row a pass is on
 *   `$input.<name> = <test>`     `{"$state":{"path":"<name>","fallback":<test>}}`, a Flow input and its test value
 *   `$step.<label>.<output>...`  `{"$state":{"path":"$node.<key>.<output>..."}}`, an earlier step's output,
 *                                by the key the labelled step's node has
 *
 * Names follow the draft's rules (`AUTOMATION_STUDIO_FLOW_DRAFT_ROW_FIELD`,
 * `AUTOMATION_STUDIO_FLOW_DRAFT_INPUT_NAME`). Whether the graph can honour a
 * binding -- a row outside a loop, an output read before it exists -- is the
 * checker's question once the plan exists, never this reader's.
 */
export function automationStudioScriptBinding(text: string, parameter: AutomationNodeParameter | undefined, scope: AuthoringScriptBindingScope): { value: JsonValue } | { refused: string } | undefined {
  const written = text.trim();
  if (!written.startsWith("$")) return parameter?.allowStateBinding === false ? undefined : nestedBindings(written, scope);
  return wholeBinding(written, parameter, scope);
}

/** A value that is one binding and nothing else, read as `automationStudioScriptBinding` says. */
function wholeBinding(written: string, parameter: AutomationNodeParameter | undefined, scope: AuthoringScriptBindingScope): { value: JsonValue } | { refused: string } | undefined {
  if (written === WHOLE_ROW) return { value: automationStudioStateBinding(ROW_NAME) };
  const row = ROW_FORM.exec(written);
  if (row) {
    const field = row[1] ?? "";
    return AUTOMATION_STUDIO_FLOW_DRAFT_ROW_FIELD.test(field)
      ? { value: automationStudioStateBinding(`${ROW_NAME}.${field}`) }
      : { refused: `${scriptStatementQuoted(`$row.${field}`)} names no field: a row's field is one name with no dot or space, \`$row.<field>\`, one of the fields the listing reads.` };
  }
  const input = INPUT_FORM.exec(written);
  if (input) {
    const name = input[1] ?? "";
    const test = input[2]?.trim();
    if (!AUTOMATION_STUDIO_FLOW_DRAFT_INPUT_NAME.test(name) || name === ROW_NAME) {
      return { refused: `"$input.${name}" is not a bindable Flow input identifier: it starts with an ASCII letter or underscore, holds only ASCII letters, digits and underscores, and is never "${ROW_NAME}".` };
    }
    if (scope.partInputs) {
      if (!scope.partInputs.has(name)) return { refused: `"$input.${name}" is not an input of this part. A part sees only what its caller gives it: declare it with \`input: ${name}\` on the part, and give it on the step that calls the part.` };
      if (name === AUTOMATION_STUDIO_FLOW_SCRIPT_ROW_INPUT) return { refused: `"$input.${name}" cannot be read: \`input: ${name}\` is the one row of a list the caller goes through, and this part's steps stay in it by themselves. To read a value of that row, give it as an input of its own: \`input: station\`, with \`station: $row.station\` on the step that calls the part.` };
      return { value: automationStudioStateBinding(name, test === undefined || !test ? undefined : parameter ? authoringParameterValue(test, parameter) ?? test : authoringNestedValue(test)) };
    }
    if (!test) return { refused: `"$input.${name}" gives no test value: write \`$input.${name} = <the value the person gave>\`, which the build tests with and a run uses when it is given none.` };
    return { value: automationStudioStateBinding(name, parameter ? authoringParameterValue(test, parameter) ?? test : authoringNestedValue(test)) };
  }
  const step = STEP_FORM.exec(written);
  if (!step) return undefined;
  const rest = step[1] ?? "";
  const lowered = rest.toLowerCase();
  const label = [...scope.labelKeys.keys()].filter((candidate) => lowered.startsWith(`${candidate}.`)).sort((a, b) => b.length - a.length)[0];
  if (label === undefined) {
    const other = lowered.split(".")[0] ?? "";
    return { refused: scope.elsewhere(other)
      ? `"$step.${other}" names a step in another block; a step reads the output of an earlier step in its own block.`
      : `${scriptStatementQuoted(`$step.${rest}`)} names no labelled step of this block: write \`$step.<label>.<output>\`, with the label of an earlier step and an output its node declares.` };
  }
  const [output, ...fields] = rest.slice(label.length + 1).split(".");
  if (!output || !OUTPUT_ID.test(output) || fields.some((field) => !field)) {
    return { refused: `${scriptStatementQuoted(`$step.${rest}`)} names no output: write \`$step.${label}.<output>\`, or \`$step.${label}.<output>.<field>\`, with an output that step's node declares.` };
  }
  return { value: automationStudioStateBinding([AUTOMATION_NODE_OUTPUT_REFERENCE_ROOT, scope.labelKeys.get(label)!, output, ...fields].join(".")) };
}

/**
 * A written list or object with every binding inside it read as the state
 * binding it names, the first binding's refusal, or nothing when it holds none
 * -- which leaves it to the ordinary reader, exactly as before (see the header).
 * A parameter that takes no binding is never searched: its value is left as
 * written, for validation to answer.
 *
 * JSON is read first. Only where that fails, keys and `$step`/`$row` bindings
 * written bare are quoted and the text read again; a `$input` binding carries
 * its test value after a space, so it is read only when quoted.
 */
function nestedBindings(written: string, scope: AuthoringScriptBindingScope): { value: JsonValue } | { refused: string } | undefined {
  if (!/^[[{]/u.test(written) || !written.includes("$")) return undefined;
  const parsed = jsonValue(written) ?? jsonValue(written.replace(BARE_BINDING, "$1\"$2\"").replace(BARE_KEY, "$1\"$2\":"));
  if (parsed === undefined) return undefined;
  const state = { found: false, refused: undefined as string | undefined };
  const value = withBindings(parsed, scope, state, 0);
  if (state.refused !== undefined) return { refused: state.refused };
  return state.found ? { value } : undefined;
}

function withBindings(value: JsonValue, scope: AuthoringScriptBindingScope, state: { found: boolean; refused: string | undefined }, depth: number): JsonValue {
  if (state.refused !== undefined || depth > MAXIMUM_DEPTH) return value;
  if (typeof value === "string") {
    const bound = value.trim().startsWith("$") ? wholeBinding(value.trim(), undefined, scope) : undefined;
    if (!bound) return value;
    if ("refused" in bound) {
      state.refused = bound.refused;
      return value;
    }
    state.found = true;
    return bound.value;
  }
  // A state binding written as one is already what the run reads, and its path
  // is a run-state path -- a draft's own `$step.<step id>` among them -- never
  // a script's label, so it is kept exactly as written.
  if (!value || typeof value !== "object" || isAutomationNodeParameterStateBinding(value)) return value;
  if (Array.isArray(value)) return value.map((item) => withBindings(item, scope, state, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withBindings(item, scope, state, depth + 1)]));
}

/** Text read as the JSON it spells, or nothing. */
function jsonValue(text: string): JsonValue | undefined {
  try {
    return JSON.parse(text) as JsonValue;
  } catch (failure) {
    if (failure instanceof SyntaxError) return undefined;
    throw failure;
  }
}

/** A state binding as the executor reads one (`nodes/parameter-bindings.ts`). */
export function automationStudioStateBinding(path: string, fallback?: JsonValue): JsonObject {
  return { $state: { path, ...(fallback === undefined ? {} : { fallback }) } };
}
