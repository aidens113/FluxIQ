// The formats a domain's build state accepts for its names (`./store.ts`).
//
// These are format rules, not bounds on what a domain keeps: a key or id is a
// plain name, which is what lets every one of them name a record of its own
// (`./segment.ts`). How large a value is, how many keys a build holds and how
// many builds a Flow keeps are never limited (t1124): a build keeps what it
// may still need, and its state goes when the build ends (`./store.ts`).

export const AUTOMATION_STUDIO_DOMAIN_BUILD_STATE_FORMATS = Object.freeze({
  /** A key: a plain name, as a domain names its own memory. */
  key: /^[A-Za-z0-9._:-]{1,120}$/u,
  /** A domain, project, Flow or build id, as Core's other stores accept them. */
  id: /^[A-Za-z0-9._:-]{1,200}$/u
});
