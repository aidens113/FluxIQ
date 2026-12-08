// The `handlers` override (I4): the overrides schema accepts it as the setting's own schema checks
// it, the merge of a declaration and a run carries it, and overrides without it keep their digest.
import { describe, expect, it } from "vitest";
import { SETTINGS_REGISTRY } from "../../../settings/index.ts";
import { fluxNodeOverridesSchema, needHandlersSchema, resolveFluxNodeOverrides, type NeedHandlerRegistration } from "../index.ts";

type Http = Extract<NeedHandlerRegistration, { use: "http" }>;

const PAGER: Http = { use: "http", kinds: ["person_check", "permission"], url: "https://hooks.example.org/fluxiq", secretRef: "handlers.pager", deadlineMs: 60_000, order: 2 };
const LOCAL: Http = { use: "http", kinds: ["person_check"], url: "http://127.0.0.1:8080/need", secretRef: "local", deadlineMs: 5_000 };

function codes(value: unknown): string[] {
  const parsed = fluxNodeOverridesSchema.safeParse(value);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => {
    const code = issue.code === "custom" && typeof issue.params?.["code"] === "string" ? issue.params["code"] : issue.code;
    return `/${issue.path.join("/")} ${code}`;
  });
}

describe("the handlers override", () => {
  it("is a registered overrides setting, merged by id, settable at every layer", () => {
    const definition = SETTINGS_REGISTRY.find((entry) => entry.key === "handlers");
    expect(definition).toMatchObject({ kind: "behaviour", merge: "entries", carrier: "overrides", default: {} });
    expect(definition?.layers).toEqual(["default", "server", "workspace", "project", "client", "fluxnode", "run"]);
    expect(definition?.schema).toBe(needHandlersSchema);
  });

  it("is accepted by fluxNodeOverridesSchema: https, http on loopback, and off", () => {
    expect(codes({ handlers: { pager: PAGER, local: LOCAL, inherited: { use: "off" } } })).toEqual([]);
    expect(codes({ handlers: { "local-6": { ...LOCAL, url: "http://[::1]:9/x" } } })).toEqual([]);
    expect(codes({ handlers: { "local-name": { ...LOCAL, url: "http://localhost/x" } } })).toEqual([]);
    expect(codes({ handlers: {} })).toEqual([]);
  });

  it("refuses what a registration may not be", () => {
    expect(codes({ handlers: { pager: { ...PAGER, url: "http://hooks.example.org/x" } } })).not.toEqual([]);
    expect(codes({ handlers: { pager: { ...PAGER, url: "https://name:pw@hooks.example.org/x" } } })).not.toEqual([]);
    expect(codes({ handlers: { pager: { ...PAGER, url: "ftp://hooks.example.org/x" } } })).not.toEqual([]);
    expect(codes({ handlers: { pager: { ...PAGER, kinds: [] } } })).not.toEqual([]);
    expect(codes({ handlers: { pager: { ...PAGER, kinds: ["person_check", "person_check"] } } })).not.toEqual([]);
    expect(codes({ handlers: { pager: { ...PAGER, kinds: ["anything"] } } })).not.toEqual([]);
    expect(codes({ handlers: { pager: { ...PAGER, deadlineMs: 999 } } })).not.toEqual([]);
    expect(codes({ handlers: { pager: { ...PAGER, deadlineMs: 7 * 86_400_000 + 1 } } })).not.toEqual([]);
    expect(codes({ handlers: { pager: { ...PAGER, secretRef: "" } } })).not.toEqual([]);
    expect(codes({ handlers: { pager: { use: "plugin" } } })).not.toEqual([]);
    expect(codes({ handlers: { pager: { use: "off", url: "https://a.example" } } })).not.toEqual([]);
    expect(codes({ handlers: { person: LOCAL } })).not.toEqual([]);
    expect(codes({ handlers: { "-leading": LOCAL } })).not.toEqual([]);
  });

  it("names a safety word written into a registration as the refusal it is", () => {
    expect(codes({ handlers: { pager: { ...PAGER, grant: true } } })).toEqual(["/handlers/pager/grant overrides.safety_not_overridable"]);
  });

  it("is carried by resolveFluxNodeOverrides: a run's entry replaces the declared one whole, and off drops it", async () => {
    const { overrides } = await resolveFluxNodeOverrides({ handlers: { pager: PAGER, local: LOCAL } }, { handlers: { pager: { ...PAGER, deadlineMs: 10_000 }, local: { use: "off" } } });
    expect(overrides.handlers).toEqual({ pager: { ...PAGER, deadlineMs: 10_000 } });
  });

  it("is left out when no entry survives, so overrides that name no handler keep their digest", async () => {
    const none = await resolveFluxNodeOverrides(undefined, undefined);
    const dropped = await resolveFluxNodeOverrides({ handlers: { local: LOCAL } }, { handlers: { local: { use: "off" } } });
    expect(dropped.overrides).not.toHaveProperty("handlers");
    expect(dropped.digest).toBe(none.digest);
    const named = await resolveFluxNodeOverrides({ handlers: { local: LOCAL } }, undefined);
    expect(named.digest).not.toBe(none.digest);
    expect(named.judgeDigest).toBe(none.judgeDigest);
  });
});
