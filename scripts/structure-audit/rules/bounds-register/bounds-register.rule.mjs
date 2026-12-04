// Every fixed numeric bound in the product source is registered with a class
// and a reason, and a bound registered as `cuts` fails.
//
// Why. A fixed number that quietly shortens data, ends an attempt or resets a
// round is the failure the user keeps naming: "No arbitrary limit ends or resets
// a run", "Preview limits never limit captured data", "Fix the root cause, never
// cap the symptom". Written guidance did not stop one from appearing in each new
// lane, so the standard is a check that fails the build. Each bound is written
// down once, with what kind of bound it is and why it may exist; anything that
// cuts what is captured, read or kept, or ends or resets a round, an attempt or
// a run, has no honest class except `cuts`, and `cuts` fails, so it has to be
// removed at its root instead (a memory that must not grow gets an owner that
// ends its life, not a number that drops its oldest part).
//
// What is counted, in the script files under `CONFIG.boundsRegister.paths` (POSIX
// prefixes, `*` matching one path segment; test files and anything under a
// `CONFIG.testRootDirNames` directory are skipped). Names are split into words the
// way web-vocabulary splits them, a trailing "s", "es" or "ies" aside, so `maxRows`,
// `MAX_ROWS` and `rowLimits` match, while `CAPTURE_X` (capture, x) and `DOMAIN`
// (domain) do not (words.mjs). A bound name has a word of one of three lists:
//
//   limits   max, maximum, min, minimum, limit, retained, remembered, keep, kept, most,
//            cap, capped, bound, budget, ceiling, allowance, truncate, cutoff
//   ends     attempt, retry, round, step, pass, page, window, timeout, deadline, shown,
//            listed, recent, history: what ends or cuts a run (t1131 finding 16). Under
//            these, a literal 0, 1 or -1 is a counter or a sentinel and is not counted,
//            and an object literal is not read as a whole (`const page = { total: 3 }`
//            is data); the limit words still do both.
//   sizes    count, size, length: only in the name of a constant (forms a and b), never
//            in an object literal or a parameter, where they are ordinary data
//
// A numeric constant expression (numeric literals, names, property accesses,
// parentheses, `as`/`satisfies`, unary + and -, arithmetic and shifts, with at least
// one numeric literal) given to such a name. Forms by name:
//
//   a  const/let/var at any scope:  const MAX_ROWS = 200;          key MAX_ROWS
//   b  class property:              private readonly maxAge = 30;  key Cache.maxAge
//   c  object-literal property whose own name is a bound name, or which sits at any
//      depth in the initializer of a const or class property whose name is a limit name:
//        const LIMITS = Object.freeze({ pageSize: 50 })           key LIMITS.pageSize
//        { maxItems: 5 }                                          key maxItems
//      (an object literal inside a JSX attribute is a display style and is skipped)
//   d  parameter or destructuring default: function f(limit = 10)  key limit
//   e  fallback of a bound name:           options.maxSteps ?? 250  key maxSteps
//      (a fallback of 0 reads an absent value as none, and is not counted)
//   j  a function whose whole body returns a numeric literal, under a bound name:
//        function maxRows() { return 200; }                         key maxRows()
//   k  `Infinity`, `Number.MAX_SAFE_INTEGER`, `Number.MAX_VALUE` or
//      `Number.POSITIVE_INFINITY` handed to a bound name through a, b, c, d, e or an
//      assignment: a stand-in for "no count". Unregistered, it fails with its own
//      message: make the count optional (absent means no count).
//
// And forms with no name, found by what the number does (inline.mjs). Key
// `<enclosing function>:<what>:<n>`, stable under line moves; JSX is skipped:
//
//   f  .slice(0, n), .slice(-n), .slice(n) with a literal n above 1, on a value that is
//      kept or returned (the end of its chain is a return, an initializer, an
//      assignment, a property or element, a call argument other than logging or
//      String, or a span of a template literal: words cut inside a message, t1131).
//      A slice directly on a hash, hex, ISO date, uuid, `toString(radix)` or
//      `digest` result, or on a name with such a word, is string formatting and skipped.
//   g  .splice with a literal above 1 in its first two arguments
//   h  Math.min(x, n) with a literal n above 1
//   i  .length > n, .length >= n, .size > n (or the reverse) with a literal n above 1 as
//      the condition of an if or while whose body throws, breaks, continues, deletes,
//      shifts, pops, splices, slices or assigns .length; or, inside a loop, returns
//
// The same key twice in one file is one entry; the finding names its first line.
//
// The register (`CONFIG.boundsRegister.register`, JSON) is
// { "entries": { "<repo path>": { "<key>": { "class": "...", "reason": "..." } } } }.
// The classes:
//
//   wire        a message, byte, protocol or storage format size
//   safety      input validation, secret screening, an abuse guard
//   model-view  shortens only what a model sees, through the token allowance
//   rule        a value the user set; the reason quotes the user
//   ui          a person-facing display dimension; the data is unchanged
//   numeric     a math or encoding constant, or a value's own range
//   threshold   a decision threshold compared with a measured value; cuts nothing
//   timing      a wait or poll interval that ends nothing
//   owned       in a path another lane owns; the reason names the lane and the
//               apparent class, and the entry is reclassified when that lane lands
//   cuts        limits captured, read or kept data, or ends or resets a round,
//               an attempt or a run
//
// Findings, all failing, never baselined: a bound with no entry; an entry of class
// `cuts`; an unknown class or an empty reason; a stale entry (its key is no longer
// found, or its path is not scanned). With no `boundsRegister` key the rule is silent.
//
// The holes, stated rather than hidden. The audit reads names and syntax, so:
//   - a bound under a name with none of the words above, held in a call other than
//     Math.min (`clamp(x, 5)`, `Math.max(5, ...)`), written as `.at(n)`, `.substring`,
//     `.substr`, `.length = n`, `take(n)`, a loop `i < 5` or `i >= 5`, or computed from
//     a string, is not seen;
//   - a number assembled in a variable first, a bound written in a file outside the
//     configured paths, and a bound in JSX (a list shown by a component) are not seen;
//   - a length check whose body only returns (outside a loop), or whose condition is a
//     ternary, `.length < n`, or an equality, is not seen;
//   - a slice whose result is only logged (`console.log(list.slice(0, 5))`) is skipped by
//     design, and a cut made in a helper a template calls is seen only in that helper;
//   - the words history, recent and listed find almost nothing and are kept; count, size
//     and length are not read in an object literal or a parameter, so `{ size: 5 }` and
//     `f(size = 5)` are not seen;
//   - a literal 0, 1 or -1 under an "ends" word is read as a counter, so `attempts: 1`
//     (one try, no retry) is not seen;
//   - the rule cannot tell a registered class from a true one; that is what the reason,
//     read in review, is for.

import { scanBounds } from "./scan.mjs";

export const id = "bounds-register";
export const title = "Every fixed numeric bound is registered with a class and a reason, and none cuts";

const CLASSES = new Set(["wire", "safety", "model-view", "rule", "ui", "numeric", "threshold", "timing", "owned", "cuts"]);
const CLASS_LIST = [...CLASSES].join(", ");

const escape = (text) => text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

function prefixMatcher(patterns) {
  const expressions = patterns.map((pattern) => new RegExp(`^${pattern.replace(/\/+$/, "").split("/").map((part) => (part === "*" ? "[^/]+" : escape(part))).join("/")}(/|$)`));
  return (file) => expressions.some((expression) => expression.test(file));
}

function scannedFiles(ctx, paths) {
  const covered = prefixMatcher(paths);
  const roots = new Set(ctx.CONFIG.testRootDirNames ?? []);
  return ctx.scriptFiles.map(ctx.normalize)
    .filter((file) => covered(file) && !ctx.isTestFile(file) && !file.split("/").slice(0, -1).some((segment) => roots.has(segment)));
}

function loadRegister(ctx, registerPath) {
  try {
    const entries = JSON.parse(ctx.read(registerPath))?.entries;
    if (entries === null || typeof entries !== "object" || Array.isArray(entries)) return { error: `${registerPath} must be { "entries": { "<repo path>": { "<key>": { "class", "reason" } } } }.` };
    return { entries };
  } catch (error) {
    return { error: `${registerPath} could not be read as the bounds register (${error instanceof Error ? error.message : String(error)}).` };
  }
}

const fail = (key, path, message, line) => ({ rule: id, key, value: 1, limit: 0, path, ...(line ? { line } : {}), message, severity: "fail", ratchet: false });

const validEntry = (entry) => entry !== null && typeof entry === "object" && CLASSES.has(entry.class) && typeof entry.reason === "string" && entry.reason.trim() !== "";

function judge(file, bound, entry, registerPath) {
  const where = `${file}:${bound.line}`;
  if (entry === undefined && bound.form === "k") {
    return fail(`${file}::${bound.key}::unregistered`, file,
      `${where}: ${bound.key} is given a stand-in for "no count" (Infinity or Number.MAX_*). Make the count optional: an absent value means no count, and the code reads absence. If it is a real value of a measurement (a running minimum), register it under "${file}" with a class (${CLASS_LIST}) and the reason.`, bound.line);
  }
  if (entry === undefined) {
    return fail(`${file}::${bound.key}::unregistered`, file,
      `${where}: the fixed numeric bound ${bound.key} (form ${bound.form}) is not in ${registerPath}. Register it under "${file}" with a class (${CLASS_LIST}) and the reason it may exist. If it limits captured, read or kept data, or ends or resets a round, an attempt or a run, do not register it: remove it at its root.`, bound.line);
  }
  if (!validEntry(entry)) {
    return fail(`${file}::${bound.key}::invalid`, file,
      `${where}: the register entry for ${bound.key} needs a "class" that is one of ${CLASS_LIST} and a non-empty "reason" (found ${JSON.stringify(entry)}).`, bound.line);
  }
  if (entry.class === "cuts") {
    return fail(`${file}::${bound.key}::cuts`, file,
      `${where}: ${bound.key} is registered as class "cuts" (${entry.reason.trim()}). A bound that limits captured, read or kept data, or ends or resets a round, an attempt or a run, must be removed at its root, not registered; give a memory an owner that ends its life instead of a number that drops its oldest part.`, bound.line);
  }
  return null;
}

export function run(ctx) {
  const settings = ctx.CONFIG.boundsRegister;
  if (!settings) return [];
  const registerPath = settings.register;
  const loaded = loadRegister(ctx, registerPath);
  if (loaded.error) return [fail(`${registerPath}::unreadable`, registerPath, loaded.error)];
  const entries = loaded.entries;
  const findings = [];
  const seen = new Map();

  for (const file of scannedFiles(ctx, settings.paths)) {
    const found = scanBounds(ctx.ts, ctx.parse(file));
    seen.set(file, new Set(found.map((bound) => bound.key)));
    for (const bound of found) {
      const finding = judge(file, bound, (entries[file] ?? {})[bound.key], registerPath);
      if (finding) findings.push(finding);
    }
  }

  for (const [file, keys] of Object.entries(entries)) {
    const found = seen.get(file);
    if (!found) {
      findings.push(fail(`${file}::stale-path`, file, `${registerPath}: the entries for ${file} are stale: that path is not a scanned script file (not under ${settings.paths.join(", ")}, a test file, or gone). Delete them.`));
      continue;
    }
    for (const key of Object.keys(keys ?? {})) {
      if (!found.has(key)) findings.push(fail(`${file}::${key}::stale`, file, `${registerPath}: the entry ${key} for ${file} is stale: no such fixed numeric bound is found in the file any more. Delete the entry.`));
    }
  }
  return findings;
}
