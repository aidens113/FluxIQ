import { describe, expect, it } from "vitest";
import type { ClientGatewayActivity } from "../index.ts";
import { ACTIVITY_DETAIL_INTERVAL_MS, ActivityPacer } from "../pacer.ts";
import { FakeClock } from "./fake-clock.ts";
import { TEST_HOST_WORDS } from "./test-host-words.ts";

function fixture() {
  const clock = new FakeClock(1_000);
  const pacer = new ActivityPacer({ clock, hostWords: TEST_HOST_WORDS, onChange: () => undefined });
  let sequence = 0;
  const accept = (fields: Partial<ClientGatewayActivity> & Pick<ClientGatewayActivity, "phase" | "label">) => {
    pacer.accept({ activityId: "run:one", sequence: ++sequence, subject: { kind: "run", id: "one", projectId: "project.one" }, at: "2026-11-28T00:00:00.000Z", ...fields });
    clock.advance(ACTIVITY_DETAIL_INTERVAL_MS + 1);
  };
  return { clock, pacer, accept };
}
const thought = { kind: "thought" as const, title: "Choosing the next step", status: "succeeded" as const, text: "I will check the other choice — the first attempt failed." };

describe("model wording and structured status truth", () => {
  it("prefers the model's words while the planned work is still pending", () => {
    const h = fixture();
    h.accept({ phase: "running", label: "Run started" });
    h.accept({ phase: "exploring", label: thought.title, detail: thought });
    expect(h.pacer.display()).toMatchObject({ working: true, outcome: null, status: { kind: "acting", text: "I will check the other choice, the first attempt failed." } });
  });

  it("keeps permission and loading controls authoritative over optimistic words", () => {
    const h = fixture();
    h.accept({ phase: "running", label: "Run started" });
    h.accept({ phase: "waiting_permission", label: "Waiting for your answer", detail: { ...thought, text: "Everything is finished." }, status: { kind: "person" } });
    expect(h.pacer.display()).toMatchObject({ outcome: "waiting", status: { kind: "person" } });
    const loading = fixture();
    loading.accept({ phase: "running", label: "Run started" });
    loading.accept({ phase: "exploring", label: thought.title, detail: thought, status: { kind: "page_loading" } });
    expect(loading.pacer.display()?.status).toMatchObject({ kind: "page_loading", text: "Waiting for loading to finish" });
  });

  it("a late human message cannot reopen or succeed a failed run", () => {
    const h = fixture();
    h.accept({ phase: "failed", label: "Run failed", final: true });
    h.accept({ phase: "exploring", label: thought.title, detail: { ...thought, text: "I will finish it now." } });
    expect(h.pacer.display()).toMatchObject({ working: false, outcome: "failed", status: null });
  });
});
