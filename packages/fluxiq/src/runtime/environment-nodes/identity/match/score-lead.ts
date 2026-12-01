/** Whether the best score leads another by at least the margin; a tie never does. Compared at the scores' rounded precision. */
export function environmentNodeScoreLeads(best: number, other: number, margin: number): boolean {
  const lead = Math.round((best - other) * 1_000) / 1_000;
  return lead > 0 && lead >= margin;
}
