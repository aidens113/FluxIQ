/**
 * A claim row whose columns disagree with the record it holds, or whose record cannot be read: its command id, its run
 * (the column a run's claims are read by) or its record's size is not what Core wrote. Both the index that holds such
 * rows and the read that looks for them use this one text.
 */
export const AUTOMATION_STUDIO_COMMAND_MISFILED_CLAIM_SQL = "case when json_valid(claim_json) and length(cast(claim_json as blob)) <= 8192 then command_id is not json_extract(claim_json, '$.binding.commandId') or run_id is not json_extract(claim_json, '$.binding.runId') else 1 end = 1";
