/** The levels a line's indentation shows by itself. */
const INDENTED_LEVELS = 64;

/**
 * How a line opens: two spaces for each level it is at, then its id in brackets.
 * Past the levels a reader tells apart by their spaces, the indentation stops
 * growing and the line says its level after the id, so a line's length never
 * depends on how deep the environment nests.
 */
export function environmentViewLineStart(id: string, depth: number): string {
  return depth <= INDENTED_LEVELS ? `${"  ".repeat(depth)}[${id}]` : `${"  ".repeat(INDENTED_LEVELS)}[${id}] (level ${depth})`;
}
