// How long one handler's turn at a need may last: the same bounds a person's wait has
// (`deadlines.personWaitMs`), from one second to a week, so an in-process handler is held to the
// rule a `handlers` setting entry is.

import { z } from "zod";

export const needHandlerDeadlineMsSchema = z.number().int().min(1_000).max(7 * 86_400_000);
