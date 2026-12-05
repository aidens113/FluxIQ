// How rows are printed: a few lines for each run as it ends, and one table at the end.

/** Whether a row counts against the exit code: it failed, and its task is not marked as pending. */
export function fails(row) {
  return !row.ok && !row.pendingOn && !row.notRun;
}

/** One word for how a row came out. */
export function resultOf(row) {
  if (row.notRun) return "NOT RUN LIVE";
  if (row.pendingOn) return row.ok ? "passed (marked pending)" : `PENDING on ${row.pendingOn.task}`;
  return row.ok ? "pass" : "FAIL";
}

/** The lines printed when a run ends: how it ended, what it cost and read from the prompt cache, what was done, and every reason it failed. */
export function runLines(row) {
  const name = [row.situation ? `situation ${row.situation}` : undefined, row.world, row.task, row.status === undefined ? row.run : `run ${row.run}`].filter(Boolean).join(" / ");
  const lines = [`${name}: ${resultOf(row)}`];
  if (row.status !== undefined) {
    lines.push(`  ended ${row.status}${row.path ? `, ${row.path}` : ""}${row.verdict?.label ? `, ${row.verdict.label} by ${row.verdict.by}` : ""}`);
    lines.push(`  model calls: ${callsText(row)}, ${costText(row)}, ${timeText(row)}`);
    // Each call's prompt-cache tokens read/written, where its provider said (a live run's; the simulated model says none).
    if (row.calls?.cache) lines.push(`  prompt cache, tokens read/written per call: ${row.calls.cache}`);
    lines.push(`  acts: ${row.acts?.length ? row.acts.join("; ") : "none"}`);
    lines.push(`  oracle: ${row.oracle?.ok ? "ok" : "no"}`);
  }
  for (const reason of row.reasons ?? []) lines.push(`  - ${reason}`);
  for (const note of row.notes ?? []) lines.push(`  note: ${note}`);
  if (row.notRun) lines.push(`  not run live: ${row.notRun}`);
  if (row.pendingOn) lines.push(`  pending on ${row.pendingOn.task}: ${row.pendingOn.why}`);
  if (row.folder) lines.push(`  folder: ${row.folder}`);
  return lines;
}

/** The final table, one line per row, then a line of counts. */
export function tableLines(rows) {
  const header = ["world", "task", "run", "status", "path", "model calls", "cost", "time", "oracle", "acts", "result"];
  const body = rows.map((row) => [
    row.world ?? "",
    row.situation ? `${row.task ?? ""} [${row.situation}]` : row.task ?? "",
    String(row.run ?? ""),
    row.status ?? "",
    row.path ?? "",
    row.status === undefined ? "" : callsText(row),
    row.status === undefined ? "" : costText(row),
    row.status === undefined ? "" : timeText(row),
    row.oracle ? (row.oracle.ok ? "ok" : "no") : "",
    row.acts ? String(row.acts.length) : "",
    resultOf(row)
  ]);
  const widths = header.map((title, column) => Math.max(title.length, ...body.map((cells) => cells[column].length)));
  const line = (cells) => cells.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd();
  const failed = rows.filter(fails).length;
  const pending = rows.filter((row) => row.pendingOn && !row.ok).length;
  const notRun = rows.filter((row) => row.notRun).length;
  const passed = rows.filter((row) => row.ok).length;
  return [
    line(header),
    line(widths.map((width) => "-".repeat(width))),
    ...body.map(line),
    "",
    `${rows.length} row(s): ${passed} passed, ${failed} failed, ${pending} pending${notRun ? `, ${notRun} not run live` : ""}.`
  ];
}

function callsText(row) {
  const kinds = Object.entries(row.calls?.kinds ?? {}).map(([kind, count]) => `${count} ${kind}`).join(", ");
  return kinds ? `${row.calls.total} (${kinds})` : String(row.calls?.total ?? 0);
}

function costText(row) {
  return row.costUsd === null || row.costUsd === undefined ? "$?" : `$${row.costUsd.toFixed(4)}`;
}

function timeText(row) {
  return row.ms === null || row.ms === undefined ? "?" : `${(row.ms / 1000).toFixed(1)} s`;
}
