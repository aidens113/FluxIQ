import { describe, expect, it } from "vitest";
import { SERVER_FILE_REGISTRY } from "../../registry/index.ts";
import { ServerSettingsFileError } from "../file-error.ts";
import { parseServerSettingsFile } from "../parse.ts";

const FILE = "fluxiq.settings.json";

/** Every problem the file earns, one line each. */
function problems(text: string): readonly string[] {
  try {
    parseServerSettingsFile(text, FILE);
  } catch (error) {
    if (error instanceof ServerSettingsFileError) return error.problems;
    throw error;
  }
  return [];
}
const of = (settings: unknown, rest: Record<string, unknown> = {}): readonly string[] => problems(JSON.stringify({ version: 1, settings, ...rest }));

describe("parseServerSettingsFile", () => {
  it("answers the file's values flat, as the server layer, from naming the file", () => {
    const text = JSON.stringify({ $schema: "https://getfluxiq.com/schemas/fluxiq.settings.json", version: 1, settings: { budgetUsd: 2, judge: "always", deadlines: { llmCallMs: 30_000 }, offlineEngine: true, server: { signup: "off", gatewayTrace: true } } });
    expect(parseServerSettingsFile(text, "/etc/fluxiq/fluxiq.settings.json")).toEqual({
      path: "/etc/fluxiq/fluxiq.settings.json",
      count: 6,
      layer: { from: FILE, values: { budgetUsd: 2, judge: "always", "deadlines.llmCallMs": 30_000, offlineEngine: true, "server.signup": "off", "server.gatewayTrace": true } }
    });
  });

  it("reads a file saved with a byte order mark, and one that sets nothing", () => {
    expect(parseServerSettingsFile(`﻿${JSON.stringify({ version: 1, settings: {} })}`, FILE)).toMatchObject({ count: 0, layer: { values: {} } });
  });

  // The plan's table of messages, the file's rows.
  it("says a value out of range with its bounds, its unit and what it is", () => {
    expect(of({ deadlines: { llmCallMs: 90_000 } })).toEqual(["fluxiq.settings.json: settings.deadlines.llmCallMs: must be from 1000 to 45000 milliseconds; it is 90000."]);
  });
  it("says the nearest setting to an unknown one", () => {
    expect(of({ retrys: 3 })).toEqual(["fluxiq.settings.json: settings.retrys: is not a setting. Did you mean retries?"]);
  });

  it("reports every problem in one pass, each naming the file and the key", () => {
    expect(of({ budgetUsd: -1, judge: "sometimes", deadlines: { llmCallMs: 2000.5, judgeMs: "soon" }, recordings: "yes", retryWaits: { backoffMs: [250, -5] }, pace: 3, somethingElse: 1 }, { version: 2, locks: ["server.signup"], retries: 4 })).toEqual([
      `${FILE}: locks: is not part of a settings file, which holds "$schema", "version", "settings".`,
      `${FILE}: retries: is written inside "settings".`,
      `${FILE}: version: must be 1.`,
      `${FILE}: settings.somethingElse: is not a setting.`,
      `${FILE}: settings.pace: is a group of settings, written as an object.`,
      `${FILE}: settings.budgetUsd: must be from 0 to 100000 dollars; it is -1.`,
      `${FILE}: settings.judge: must be one of auto, always, off.`,
      `${FILE}: settings.deadlines.llmCallMs: must be a whole number, from 1000 to 45000 milliseconds; it is 2000.5.`,
      `${FILE}: settings.deadlines.judgeMs: must be a whole number, from 30000 to 1800000 milliseconds.`,
      `${FILE}: settings.recordings: must be true or false.`,
      `${FILE}: settings.retryWaits.backoffMs.1: must be from 0 to 30000 milliseconds; it is -5.`
    ]);
  });

  it("says what else does not fit in plain words", () => {
    expect(of({ assistant: { allowanceUsd: -0.5 } })).toEqual([`${FILE}: settings.assistant.allowanceUsd: must be 0 or more dollars; it is -0.5.`]);
    expect(of({ retries: 2 })).toEqual([`${FILE}: settings.retries: must be from 3 to 100; it is 2.`]);
    expect(of({ retries: null })).toEqual([`${FILE}: settings.retries: must be a whole number, from 3 to 100.`]);
    expect(of({ judgeCriteria: "be kind" })).toEqual([`${FILE}: settings.judgeCriteria: must be a list of at most 20.`]);
    expect(of({ prompts: { "core.output_rules": { mode: "shout", text: "x" } } })).toEqual([`${FILE}: settings.prompts.core.output_rules.mode: must be one of append, replace, default.`]);
    expect(of({ judgeCriteria: ["fine", " "] })).toEqual([`${FILE}: settings.judgeCriteria.1: must not be empty.`]);
    expect(of({ prompts: { "core.output_rules": { mode: "append", text: "x".repeat(40_000) } } })).toEqual([`${FILE}: settings.prompts.core.output_rules.text: must be at most 4000 characters; it has 40000.`]);
    expect(of({ prompts: { "no.such_section": { mode: "append", text: "x" } } })[0]).toMatch(/^fluxiq\.settings\.json: settings\.prompts\.no\.such_section: "no\.such_section" is not a prompt section/u);
    expect(problems("[]")).toEqual([`${FILE}: must be one object: { "version": 1, "settings": { ... } }.`]);
    expect(problems(JSON.stringify({ version: 1 }))).toEqual([`${FILE}: settings: must be an object of setting names and their values.`]);
    expect(of({}, { $schema: 4 })).toEqual([`${FILE}: $schema: must be text: the address of the schema an editor checks the file with.`]);
  });

  it("says where JSON goes wrong, and never quotes the file", () => {
    expect(problems('{\n  "version": 1,\n}')).toEqual([`${FILE}: is not valid JSON (line 3, column 1).`]);
    expect(problems('{ "apiKey": sk-live-1234 }')[0]).not.toContain("sk-live");
  });

  it("refuses a secret and a record kept elsewhere, saying where each goes and never its value", () => {
    const secret = "sk-ant-not-a-real-key-0123456789";
    const said = of({ apiKey: secret, CLAUDE_API_KEY: secret, server: { email: { password: secret } }, models: { keys: { main: secret }, keyChoice: secret }, iam: { policies: [secret] }, tenancy: { isolation: secret }, judge: secret, budgetUsd: secret, model: `${secret} ${secret}` });
    expect(said.join("\n")).not.toContain(secret);
    const line = (key: string): string | undefined => said.find((problem) => problem.startsWith(`${FILE}: settings.${key}: `));
    for (const key of ["apiKey", "CLAUDE_API_KEY"]) expect(line(key)).toContain("Model keys go in the panel's Settings, under Model keys");
    expect(line("models.keys")).toBe(`${FILE}: settings.models.keys: is kept as secret keys (Settings, Model keys), never as a value.`);
    expect(line("models.keyChoice")).toBe(`${FILE}: settings.models.keyChoice: is kept as secret keys (Settings, Model keys), never as a value.`);
    expect(line("iam.policies")).toBe(`${FILE}: settings.iam.policies: is kept as identity and access (IAM policies), never as a value.`);
    expect(line("tenancy.isolation")).toBe(`${FILE}: settings.tenancy.isolation: is kept as the platform's tenant records, never as a value.`);
    expect(line("model")).toContain("A model id is 1 to 128 of letters");
  });

  it("refuses every pointer entry in the registry", () => {
    for (const { key } of SERVER_FILE_REGISTRY.filter(({ record }) => record !== undefined)) {
      const [group, name] = key.split(".") as [string, string];
      expect(of({ [group]: { [name]: "x" } })).toHaveLength(1);
    }
  });

  it("is an error whose message is every problem and that carries no stack", () => {
    const error = ((): ServerSettingsFileError => {
      try {
        parseServerSettingsFile(JSON.stringify({ version: 1, settings: { retries: 1, somethingElse: 1 } }), FILE);
      } catch (caught) {
        return caught as ServerSettingsFileError;
      }
      throw new Error("not refused");
    })();
    expect(error.message.split("\n")).toEqual([`${FILE}: settings.somethingElse: is not a setting.`, `${FILE}: settings.retries: must be from 3 to 100; it is 1.`]);
    expect(error).toMatchObject({ code: "fluxiq.settings_file_invalid", file: FILE, stack: "" });
  });
});
