// What the ledger's own rows of `mutation_records` are, as the index that holds the ones Core could not have written and
// the read that looks for them both say it.

/** A mutation row that is one of the ledger's, by any of the three marks one carries. */
const LEDGER = "(owner_kind = 'gateway_command' or operation_kind like 'gateway_command.%' or mutation_id like 'command.%')";
/** Such a row written as Core writes one: `<command id>.<operation>`, owned by its command, of that operation, with a request digest. */
const WELL_FORMED = `(instr(cast(mutation_id as blob), x'00') = 0 and instr(cast(request_digest as blob), x'00') = 0
  and substr(mutation_id, 1, 8) = 'command.' and substr(mutation_id, 9, 64) not glob '*[^a-f0-9]*' and length(substr(mutation_id, 9, 64)) = 64
  and substr(mutation_id, 73) in ('.claim', '.receipt', '.unknown', '.unsent_refusal')
  and owner_kind = 'gateway_command' and owner_id = substr(mutation_id, 1, 72) and operation_kind = 'gateway_command' || substr(mutation_id, 73)
  and length(request_digest) = 71 and substr(request_digest, 1, 7) = 'sha256:' and substr(request_digest, 8) not glob '*[^a-f0-9]*')`;
/** Such a row's outcome: committed, or failed with a readable error and no response. */
const SETTLED = "(status = 'committed' or (status = 'failed' and response_json is null and typeof(error_json) = 'text' and length(cast(error_json as blob)) <= 8192))";

/** The ledger's mutations, and which of them are sound: `unsound` is the index's own condition, so a read by it is of those rows alone. */
export const AUTOMATION_STUDIO_COMMAND_LEDGER_MUTATION_SQL = {
  wellFormed: WELL_FORMED,
  unsound: `${LEDGER} and (${WELL_FORMED} and ${SETTLED}) is not 1`,
  committed: "owner_kind = 'gateway_command' and status = 'committed'"
} as const;
