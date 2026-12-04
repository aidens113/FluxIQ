/**
 * One line of a rendered view. `key` is unique in the view and stays the line's
 * while it is the same thing there: a node's id, a collapsed run's id, or a head
 * line's own key. `text` is the line as a model reads it.
 */
export type EnvironmentViewLine = { key: string; text: string };
