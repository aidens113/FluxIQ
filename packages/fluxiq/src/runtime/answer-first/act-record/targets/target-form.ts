/** What says which node one is, each a digest by its name (`AutomationStudioAttemptActNodeEvidence`); an empty `uncounted` stays empty. */
export type AutomationStudioAttemptActNodeDigests = Record<string, { digest: string; exact?: true; uncounted?: string }>;

/**
 * The saved nodes one call acted on, as an act is known by them (`./known-targets.ts`): `key` is one of the act's keys,
 * `inputs` a digest of what else was sent, and each node's evidence a digest by its name. Digests alone, so what is
 * persisted beside a Flow holds no words of a view.
 */
export type AutomationStudioAttemptActTargetForm = {
  key: string;
  actionId: string;
  inputs: string;
  nodes: Record<string, AutomationStudioAttemptActNodeDigests>;
};
