// The offline engine's rows in the chat (t1114, I-7): `detail.kind: "offline"`, so it is plain
// when the engine is running and that nothing it does is done for real. One row as it starts and
// one as it ends with its counts, or one plain note where it did not run and why. Words for a
// person: what is happening, in plain sentences.

import type { ClientGatewayActivityOffline } from "@fluxiq/contracts/client-gateway";
import { emitAutomationStudioActivity } from "../../../../../runtime/activity/index.ts";
import type { AutomationStudioAnswerFirstOfflineReport } from "./contracts.ts";

type Scope = NonNullable<ClientGatewayActivityOffline["scope"]>;

/** One row: the engine started, ended with a report, or did not run (`note`, Core's sentence of why, under its own `title` where it has one). */
export function automationStudioAnswerFirstOfflineActivity(row: { phase: "started"; scope: Scope } | { phase: "ended"; scope: Scope; report: AutomationStudioAnswerFirstOfflineReport } | { phase: "ended"; scope: Scope; note: string; failed?: boolean; title?: string }): void {
  if (row.phase === "started") {
    const title = "Checking the Flow offline";
    emitAutomationStudioActivity({ phase: "building", label: title, detail: { kind: "offline", title, text: "FluxIQ is running the Flow against its recordings in the offline engine. Nothing is done for real.", status: "started", offline: { phase: "started", scope: row.scope } } });
    return;
  }
  if ("note" in row) {
    const title = row.title ?? (row.failed ? "The offline check could not run" : "Offline check not run");
    emitAutomationStudioActivity({ phase: "building", label: title, detail: { kind: "offline", title, text: row.note, status: row.failed ? "failed" : "succeeded", offline: { phase: "ended", scope: row.scope, note: row.note } } });
    return;
  }
  const { report } = row;
  const outcome = { passed: report.passed, failed: report.failed, notCovered: report.notCovered, verdict: report.verdict };
  const title = report.failed > 0 ? "The offline check found problems" : "Checked the Flow offline";
  emitAutomationStudioActivity({ phase: "building", label: title, detail: { kind: "offline", title, text: counted(report), status: report.failed > 0 ? "failed" : "succeeded", offline: { phase: "ended", scope: row.scope, outcome } } });
}

function counted(report: AutomationStudioAnswerFirstOfflineReport): string {
  const total = report.recordings.length;
  const parts = [`${report.passed} passed`, `${report.failed} failed`, ...(report.notCovered ? [`${report.notCovered} could not vouch for it`] : []), ...(report.notRun ? [`${report.notRun} could not be run`] : [])];
  return `Ran the Flow against ${total} recording${total === 1 ? "" : "s"}: ${parts.join(", ")}.`;
}
