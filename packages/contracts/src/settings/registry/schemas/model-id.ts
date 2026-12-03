import { z } from "zod";
import { FLUXNODE_MODEL_ID_PATTERN } from "../../../fluxnode/spec/model-id-pattern.ts";

/** A model id, such as "claude-haiku-5-5". */
export const modelIdSchema = z.string().regex(FLUXNODE_MODEL_ID_PATTERN, 'A model id is 1 to 128 of letters, digits, ".", "_", ":", "/" and "-".');
