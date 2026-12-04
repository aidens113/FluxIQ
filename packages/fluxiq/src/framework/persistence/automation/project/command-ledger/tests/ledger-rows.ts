// The claims, receipts and settled history the command ledger's tests write.
import { ClientGatewayCommandLedgerController as Rules, type ClientGatewayCommandClaim } from "../../../../../../client-gateway/service/command-ledger/index.ts";
import type { AutomationStudioProjectDatabasePool } from "../../database.ts";

function claim(invocationId: string, runId = "run.1"): ClientGatewayCommandClaim {
  const owner = { projectId: "project.1", runId, flowId: "flow.1", invocationId, attemptId: "node.attempt.1", effectOrdinal: 0 };
  return { binding: { schemaVersion: "gateway_command.v1", ...owner, commandId: Rules.commandId(owner), clientId: "client.1", sessionId: "session.1" }, requestDigest: Rules.digest({ items: ["synthetic"] }) };
}

function receipt(input: ClientGatewayCommandClaim) { return { schemaVersion: "gateway_command_receipt.v1" as const, commandId: input.binding.commandId, requestDigest: input.requestDigest, clientId: input.binding.clientId, sessionId: input.binding.sessionId, status: "succeeded" as const, receivedAt: Date.now(), resultDigest: Rules.digest({ result: "synthetic" }), redaction: "receipt_only" as const }; }

/** `count` settled claims of other runs, 100 a run, each with its receipt and the two mutations that wrote them; each table written by one statement. */
async function history(pool: AutomationStudioProjectDatabasePool, count: number): Promise<void> {
  const claims: unknown[][] = [], receipts: unknown[][] = [], mutations: unknown[][] = [];
  for (let index = 0; index < count; index += 1) {
    const input = claim(`invoke.${index}`, `other.${Math.floor(index / 100)}`), commandId = input.binding.commandId, ack = { ...receipt(input), receivedAt: 1 };
    const claimProof = Rules.digest({ claim: input, claimedAt: 1 }), receiptProof = Rules.digest({ claim: input, receipt: ack, committedAt: 2 });
    claims.push([commandId, input.binding.runId, JSON.stringify(input), claimProof]);
    receipts.push([commandId, JSON.stringify(ack), receiptProof]);
    for (const [operation, request, proofDigest] of [["claim", input, claimProof], ["receipt", { claim: input, receipt: ack }, receiptProof]] as const) {
      mutations.push([`${commandId}.${operation}`, `gateway_command.${operation}`, commandId, Rules.digest(request), JSON.stringify({ commandId, operation, proofDigest })]);
    }
  }
  const column = (at: number): string => `json_extract(value, '$[${at}]')`;
  const lease = await pool.acquire("project.1");
  try {
    await lease.database.run(`insert into gateway_command_claims(command_id,run_id,claim_json,proof_digest,claimed_at_ms) select ${column(0)}, ${column(1)}, ${column(2)}, ${column(3)}, 1 from json_each(?)`, [JSON.stringify(claims)]);
    await lease.database.run(`insert into gateway_command_receipts(command_id,receipt_json,proof_digest,committed_at_ms) select ${column(0)}, ${column(1)}, ${column(2)}, 2 from json_each(?)`, [JSON.stringify(receipts)]);
    await lease.database.run(`insert into mutation_records(mutation_id,operation_kind,owner_kind,owner_id,request_digest,status,response_json,created_at_ms,updated_at_ms) select ${column(0)}, ${column(1)}, 'gateway_command', ${column(2)}, ${column(3)}, 'committed', ${column(4)}, 1, 1 from json_each(?)`, [JSON.stringify(mutations)]);
  } finally { await lease.release(); }
}

export const ledgerRows = { claim, receipt, history };
