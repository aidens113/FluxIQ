import { getSeatAllowance } from "./get-seat-allowance";

/** Whether the account may hold organisation workspaces now (`iam.organisation`): its plan grants at least one seat. Asked per call, never cached. */
export async function organisationEntitled(accountId: string): Promise<boolean> {
  return (await getSeatAllowance(accountId)).limit > 0;
}
