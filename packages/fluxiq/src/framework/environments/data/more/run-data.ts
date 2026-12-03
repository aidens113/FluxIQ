import type { EnvironmentRowTable } from "../model/index.ts";

/** The Flow a run's rows are kept for. */
type Scope = { projectId: string; flowId: string };

/**
 * The rows each run's reads came back with, as `core.show_more` reaches them.
 * Owned as the run's views are: `release` is called where theirs are, when the
 * last thing that may name them ends, and nothing else lets them go. An id is
 * never given twice within a run. The rows themselves are the read's own, held
 * by reference and never cut.
 */
export class EnvironmentRunData {
  readonly #scopes = new Map<string, { next: number; tables: Map<string, EnvironmentRowTable> }>();

  /** Keeps one read's rows, and the rows its conditions left out, under new ids. */
  keep(scope: Scope, tables: { rows: EnvironmentRowTable; leftOut: EnvironmentRowTable }): { rows: string; leftOut: string } {
    const key = keyOf(scope);
    const held = this.#scopes.get(key) ?? { next: 1, tables: new Map<string, EnvironmentRowTable>() };
    this.#scopes.set(key, held);
    const ids = { rows: `rows-${held.next}`, leftOut: `rows-${held.next}-left-out` };
    held.next += 1;
    held.tables.set(ids.rows, tables.rows);
    held.tables.set(ids.leftOut, tables.leftOut);
    return ids;
  }

  table(scope: Scope, id: string): EnvironmentRowTable | undefined {
    return this.#scopes.get(keyOf(scope))?.tables.get(id);
  }

  release(scope: Scope): void {
    this.#scopes.delete(keyOf(scope));
  }
}

function keyOf(scope: Scope): string {
  return JSON.stringify([scope.projectId, scope.flowId]);
}
