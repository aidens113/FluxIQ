// t1149: Flow Settings offers no per-request LLM limits (input, output and total
// tokens, timeout, cost, provider retries, call count). No run read what a Flow
// stored there; a run's money is its purse (t1146). The form, the save payload,
// a new Flow and the loaded settings detail carry none of it.

import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams()
}));
vi.mock("../../../programs/shared-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../programs/shared-ui")>();
  return { ...actual, Modal: (props: { children: React.ReactNode; title: string }) => <section aria-label={props.title}>{props.children}</section> };
});

import * as settings from "../index";
import { FLOW_SETTINGS_DEFAULT_VALUES, FlowSettingsViewContent, buildFlowSettingsSavePayload, flowSettingsDraftFromFlow, flowSettingsFlowFromDetail, flowSettingsMetadata, type FlowSettingsDraft } from "../index";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const stored = { tokenLimits: { maxInputTokens: 8000, maxOutputTokens: 2000, maxTotalTokens: 10000 }, maxCalls: 26, timeoutMs: 20000, maxEstimatedCostUsd: 0.25, retryCount: 0 };
const flowWithStoredLimits: any = {
  flowId: "flow.stored",
  name: "Stored",
  source: { mode: "visual" },
  interface: { inputs: [], outputs: [] },
  metadata: { llmProvider: "deepseek", llmModel: "deepseek-flash", llmSecretKeyId: "key.deepseek", llmExecutionSettings: stored }
};
const LIMIT_DRAFT_FIELDS = ["llmMaxInputTokens", "llmMaxOutputTokens", "llmMaxTotalTokens", "llmTimeoutSeconds", "llmMaxCostUsd", "llmRetryCount", "llmMaxCalls"];

function textOf(node: any): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return node?.children ? textOf(node.children) : "";
}

describe("Flow Settings without per-request LLM limits", () => {
  it("has no limit constant, draft field or default", () => {
    for (const name of ["FLOW_LLM_HARD_MAX_TOKENS", "FLOW_LLM_MAX_TIMEOUT_SECONDS", "FLOW_LLM_DIAGNOSIS_MAX_COST_USD", "FLOW_LLM_EXECUTION_DEFAULTS"]) expect(Object.keys(settings)).not.toContain(name);
    const draft = flowSettingsDraftFromFlow(flowWithStoredLimits);
    for (const field of LIMIT_DRAFT_FIELDS) {
      expect(draft, field).not.toHaveProperty(field);
      expect(FLOW_SETTINGS_DEFAULT_VALUES, field).not.toHaveProperty(field);
    }
  });

  it("saves no execution settings, even for a Flow that stored some", () => {
    const payload = buildFlowSettingsSavePayload(flowWithStoredLimits, flowSettingsDraftFromFlow(flowWithStoredLimits) as FlowSettingsDraft);
    expect(payload.metadata).not.toHaveProperty("llmExecutionSettings");
    expect(payload.metadata).toMatchObject({ llmProvider: "deepseek", llmModel: "deepseek-flash", llmSecretKeyId: "key.deepseek" });
  });

  it("gives a new Flow no execution settings", () => {
    const metadata = flowSettingsMetadata({ flowId: "flow.new", name: "New", source: { mode: "visual" }, interface: { inputs: [], outputs: [] }, metadata: {} } as any);
    expect(metadata).not.toHaveProperty("llmExecutionSettings");
  });

  it("does not carry the detail's stored execution settings into the loaded Flow", () => {
    const loaded = flowSettingsFlowFromDetail(
      { flowId: "flow.stored", name: "", metadata: { summaryOnly: true }, source: { mode: "visual" } },
      { flowId: "flow.stored", name: "Stored", updatedAt: 7, settings: { llm: { provider: "deepseek", model: "deepseek-flash", secretKeyId: "key.deepseek", execution: stored } }, inputs: [], outputs: [] }
    );
    expect(loaded.metadata).not.toHaveProperty("llmExecutionSettings");
  });

  it("renders no limit control and saves no execution settings through the real form", async () => {
    const previousWindow = (globalThis as any).window;
    (globalThis as any).window = { requestAnimationFrame: () => 1, cancelAnimationFrame: () => undefined };
    const detail = {
      flowId: "flow.stored",
      name: "Stored",
      updatedAt: 7,
      settings: { llm: { provider: "deepseek", model: "deepseek-flash", secretKeyId: "key.deepseek", execution: stored } },
      inputs: [],
      outputs: []
    };
    const commands = {
      loadFlow: vi.fn(async () => ({ ok: true, payload: { flow: detail } })),
      listLlmSecrets: vi.fn(async () => ({ ok: true, payload: { keys: [{ id: "key.deepseek", name: "DeepSeek key", kind: "llm", enabled: true, provider: "DeepSeek", scope: "global" }] } })),
      listPublications: vi.fn(async () => ({ ok: true, payload: { publications: [] } })),
      saveFlow: vi.fn(async () => ({ ok: true, payload: { flow: detail } }))
    };
    let renderer!: ReactTestRenderer;
    try {
      await act(async () => {
        renderer = create(<FlowSettingsViewContent commands={commands as any} flow={{ flowId: "flow.stored", name: "Stored", updatedAt: 7, metadata: { summaryOnly: true }, source: { mode: "visual" } }} projectId="project.one" />);
      });
      const labelled = (name: string) => renderer.root.findAll((node) => typeof node.type === "string" && node.props["aria-label"] === name);
      for (const name of ["Input tokens", "Output tokens", "Total tokens", "Timeout (seconds)", "Max cost (USD)", "Provider retries", "Max calls"]) expect(labelled(name), name).toHaveLength(0);
      expect(textOf(renderer.toJSON())).not.toMatch(/per-request llm limits|max cost \(usd\)|max calls|call limit/iu);

      // Something else edited, so the save is enabled.
      await act(async () => labelled("Model")[0]!.props.onChange({ target: { value: "deepseek-v4-pro" } }));
      const buttonNamed = (name: string) => renderer.root.findAll((node) => node.type === "button" && textOf(node) === name);
      await act(async () => buttonNamed("Save Settings")[0]!.props.onClick());
      expect(commands.saveFlow).toHaveBeenCalledTimes(1);
      const request = (commands.saveFlow.mock.calls[0] as any[])[0];
      expect(request.flow.metadata).not.toHaveProperty("llmExecutionSettings");
    } finally {
      await act(async () => { renderer?.unmount(); });
      if (previousWindow === undefined) delete (globalThis as any).window;
      else (globalThis as any).window = previousWindow;
    }
  });
});
