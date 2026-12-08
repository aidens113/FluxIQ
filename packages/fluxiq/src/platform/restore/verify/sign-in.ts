import { SQLiteRepository } from "../../../framework/persistence/repository/sqlite-repository.ts";
import { readStoredState } from "../../../programs/identity-access/runtime/stored-state.ts";
import type { PlatformStore } from "../../store/index.ts";
import type { RestoreVerifyFailure, RestoreVerifyReport } from "./types.ts";

/**
 * Whether the restored people can sign in: the sign-in directory (the
 * platform root's `identity.users`) reads through Identity Access's own
 * reader, every stored credential record is one that reader accepts (a
 * damaged one would lock its person out), and every platform account has its
 * person in the directory. A credential is checked for its sealed form only;
 * nothing here can or does open it.
 */
export async function verifySignIn(stateDir: string, platform: PlatformStore, failures: RestoreVerifyFailure[]): Promise<RestoreVerifyReport["accounts"]> {
  const repository = new SQLiteRepository({ rootDir: stateDir, kind: "identity.users", layoutVersion: 2 });
  const rows = await repository.list({});
  const state = await readStoredState(repository);
  const stored = rows.filter((row) => row.data.recordType === "credential").length;
  const accepted = state.encryptedCredentials.length + state.credentials.length;
  if (accepted < stored) failures.push({ code: "verify.credential_unreadable", subject: `${stored - accepted} of ${stored} credential records` });
  const withCredential = new Set([...state.encryptedCredentials.map((entry) => entry.userId), ...state.credentials.map((entry) => entry.userId)]);
  const people = new Set(state.users.map((user) => user.id));
  if (people.size === 0) failures.push({ code: "verify.no_accounts", subject: "the sign-in directory is empty" });
  const accounts = await platform.listAccounts();
  let awaitingFirstSignIn = 0;
  for (const account of accounts) {
    if (!people.has(account.userId)) failures.push({ code: "verify.account_without_identity", subject: account.userId });
    else if (!withCredential.has(account.userId)) awaitingFirstSignIn += 1;
  }
  return {
    identityUsers: people.size,
    signInReady: [...people].filter((id) => withCredential.has(id)).length,
    platformAccounts: accounts.length,
    awaitingFirstSignIn
  };
}
