// What `fluxiq backup verify` reports: counts and record ids only, never a
// key value, a credential or a record's contents.

/** One thing a restored root got wrong: a stable code and the id it concerns. */
export type RestoreVerifyFailure = { code: string; subject: string };

export type RestoreVerifyReport = {
  ok: boolean;
  /** The first failure's code, the command's machine code; null when `ok`. */
  code: string | null;
  accounts: {
    /** People in the sign-in directory. */
    identityUsers: number;
    /** People whose sealed sign-in credential is present and well formed. */
    signInReady: number;
    /** The platform's account records (zero for a single-person root). */
    platformAccounts: number;
    /** Platform accounts that have not set their first sign-in yet (a welcome link not redeemed). */
    awaitingFirstSignIn: number;
  };
  keys: {
    /** Sealed provider keys found, in the platform's root and every workspace root. */
    checked: number;
    /** Keys whose value the restored host keyring opened, bound to their own workspace and owner. */
    opened: number;
    /** Keys sealed only to their owner's sign-in (from before host custody); not openable by the host. */
    ownerOnly: number;
  };
  tenancy: {
    workspaces: number;
    memberships: number;
    workspaceRoots: number;
    environments: number;
  };
  failures: RestoreVerifyFailure[];
};
