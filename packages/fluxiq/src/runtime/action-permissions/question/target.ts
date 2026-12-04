/**
 * One thing an act is on, as a person is asked about it: `role` is the place it
 * has in the act (a parameter's name), `kind` a plain word for what it is, `name`
 * the words on it and `within` the words on what holds it, each only words the
 * domain shows its model by its own rules, which a person may then always be
 * shown. `later` marks one known only when the act is made, as the one of the
 * row a repeat is on.
 */
export type AutomationStudioActionQuestionTarget = { role: string; kind: string; name?: string; within?: string; later?: true };
