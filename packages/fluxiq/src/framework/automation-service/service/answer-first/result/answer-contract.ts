// The answer contract (I5): the columns the request names, in its order, read once by the one reader of the person's
// words (`runtime/flow-authoring/bootstrap/answerability/instruction-columns.ts`), and whether that reader was sure.
//
// The reader is unsure where the list's closing item ran on past a name (its `cutShort`): it then names the columns
// read before that item and offers the item's leading words, which may be one more column. An unsure contract is
// stated as unsure and never narrows the answer (`./answer.ts`), and the judge is not given it (run-mwblz4aq-0baa810a,
// where a contract read wrong would have refused the right rows). A request that names no column has a sure, empty
// contract: every column the read keeps is the answer's.
import { automationStudioFlowBootstrapInstructionColumns } from "../../../../../runtime/flow-authoring/bootstrap/answerability/index.ts";
import type { AutomationStudioAnswerFirstAnswerContract, AutomationStudioAnswerFirstBoundedScope } from "./types.ts";

const UNBOUNDED_PAGINATION = /\b(?:all\s+(?:pages?|parts?|results?)|every\s+(?:page|part)|across\s+(?:all|multiple)|entire\s+(?:list|catalog)|multi[-\s]?page|paginate|through\s+(?:all|every)\s+(?:page|part)|first\s+\d+\s+(?:pages?|parts?|views?|screens?))\b/iu;
const FIRST_SLICE = /\bfront[-\s]+(?!(?:of|door|desk|row|seat|line|end|wheel|bumper|yard|porch|gate|cover|brake|tire|tyre|light|panel|pocket|side|camera|speaker|loading)\b)[a-z]+\b|\b(?:only\s+(?:the\s+)?|on\s+(?:the\s+)?|from\s+(?:the\s+)?|in\s+(?:the\s+)?)(?:first|current|initial|opening|this)\s+(?:view|part|screen|slice|section|feed|window|page)\b(?!\s+(?:of|to|through|\d)\b)|\b(?:the\s+)?(?:first|initial|opening)\s+(?:page|part|screen|slice|view)\b(?!\s+(?:of|to|through|\d|and\s+(?:the\s+)?second)\b)|\b(?:only\s+)?(?:page|part|slice)\s*1\s+only\b/iu;
const ITEM_LIMIT = /\b(?:the\s+)?(?:first|top|at\s+most|up\s+to)\s+(\d+)\s+(?!pages?\b|parts?\b|views?\b|screens?\b|slices?\b|sections?\b|days?\b|hours?\b|minutes?\b|seconds?\b|weeks?\b|months?\b|years?\b|dollars?\b|cents?\b|percent\b|points?\b|words?\b|characters?\b|bytes?\b|stars?\b|likes?\b|votes?\b|comments?\b|replies?\b|items?\s+per\b)[a-z][a-z-]*/iu;

function boundedScopeOf(instruction: string): AutomationStudioAnswerFirstBoundedScope | undefined {
  if (UNBOUNDED_PAGINATION.test(instruction)) return undefined;
  if (FIRST_SLICE.test(instruction)) return { kind: "first_slice" };
  const limitMatch = ITEM_LIMIT.exec(instruction);
  if (limitMatch) {
    const limit = Number(limitMatch[1]);
    if (Number.isInteger(limit) && limit > 0) return { kind: "item_limit", limit };
  }
  return undefined;
}

export function automationStudioAnswerFirstAnswerContractOf(instruction: string): AutomationStudioAnswerFirstAnswerContract {
  const named = automationStudioFlowBootstrapInstructionColumns(instruction);
  const scope = boundedScopeOf(instruction);
  const contractScope = scope ? { scope } : {};
  if (named.cutShort) return { columns: [...named.cutShort.named], sure: false, maybe: [...named.cutShort.leading], ...contractScope };
  return { columns: [...named], sure: true, maybe: [], ...contractScope };
}
