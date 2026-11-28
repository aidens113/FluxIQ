import { RE2JS } from "re2js";
import { dataRegexFlagsSchema, type DataRegexMatch, type DataRegexResult } from "@fluxiq/contracts/fluxnode";
import { PipelineError } from "../errors/index.ts";

/** Compile once per operation; every input gets its own matcher state. */
export function compileRegexExtractor(pattern: string, flags = "", mode: "first" | "all" = "first"): (input: string) => DataRegexResult {
  if (typeof pattern !== "string" || !dataRegexFlagsSchema.safeParse(flags).success || (mode !== "first" && mode !== "all")) throw new PipelineError("pipeline.regex_invalid", "The regex pattern, flags or mode is not valid.");
  let compiled: RE2JS;
  try {
    const options = [...flags].reduce((value, flag) => value | (flag === "i" ? RE2JS.CASE_INSENSITIVE : flag === "m" ? RE2JS.MULTILINE : RE2JS.DOTALL), 0);
    compiled = RE2JS.compile(pattern, options);
  } catch {
    throw new PipelineError("pipeline.regex_invalid", "The pattern is not supported RE2 syntax.");
  }
  const names = Object.entries(compiled.namedGroups());
  return (input) => {
    if (typeof input !== "string") throw new PipelineError("pipeline.regex_not_text", "Regex extraction needs a text value.");
    const matcher = compiled.matcher(input);
    const matches: DataRegexMatch[] = [];
    while (matcher.find()) {
      const groups = Array.from({ length: matcher.groupCount() }, (_, index) => matcher.group(index + 1));
      const named: Record<string, string | null> = {};
      for (const [name, index] of names) Object.defineProperty(named, name, { value: matcher.group(index), enumerable: true, configurable: true, writable: true });
      matches.push({ text: matcher.group()!, start: matcher.start(), end: matcher.end(), groups, named });
      if (mode === "first") break;
    }
    return { matched: matches.length > 0, matches };
  };
}
