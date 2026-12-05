// The model is told the run's inputs by name, so it binds a step to one where it uses it (t1144).
import { describe, expect, it } from "vitest";
import { automationStudioAnswerFirstInputsEntry as entry } from "../inputs-entry.ts";

describe("the entry naming the run's inputs", () => {
  it("names each input with this run's value, a secret by its name alone, and says how a step binds one", () => {
    const shown = entry({ volume: 45, well: "C2" }, ["pin"]);
    expect(shown?.toolId).toBe("core.inputs");
    expect(shown?.value.inputs).toEqual({ volume: 45, well: "C2" });
    expect(shown?.value.secret).toEqual(["pin"]);
    expect(String(shown?.value.use)).toContain("write {\"$input\": \"<name>\"} in its place, in a call that runs now or one you write");
    expect(String(shown?.value.use)).toContain("a value you read off what is in front of you is written as it is");
  });

  it("never holds a secret's value, should a secret also be among the inputs", () => {
    expect(JSON.stringify(entry({ pin: "4321", volume: 45 }, ["pin"]))).not.toContain("4321");
  });

  it("is nothing for a run with no inputs", () => {
    expect(entry(undefined, [])).toBeUndefined();
    expect(entry({}, [])).toBeUndefined();
  });

  it("uses no word of any one kind of environment", () => {
    expect(JSON.stringify(entry({ volume: 45 }, []))).not.toMatch(/page|site|web|click|browser|screen|url|element|selector/iu);
  });
});
