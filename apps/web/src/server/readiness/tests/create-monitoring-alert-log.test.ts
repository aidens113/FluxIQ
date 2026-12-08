import { describe, expect, it } from "vitest";
import { createMonitoringAlertLog, type MonitoringAlert } from "../index";

const alert: MonitoringAlert = { kind: "disk_low", severity: "warning", since: "2026-12-07T00:00:00.000Z", code: "free_space_low" };

describe("createMonitoringAlertLog", () => {
  it("writes one line when an alert is raised and one when it clears, with kind and code only", () => {
    const lines: [string, string, unknown][] = [];
    const log = createMonitoringAlertLog({ info: (m, f) => lines.push(["info", m, f]), warn: (m, f) => lines.push(["warn", m, f]), error: () => undefined });
    log.observe([alert]);
    log.observe([alert]);
    log.observe([]);
    expect(lines).toEqual([
      ["warn", "monitoring alert raised", { kind: "disk_low", code: "free_space_low" }],
      ["info", "monitoring alert cleared", { kind: "disk_low", code: "free_space_low" }]
    ]);
  });
});
