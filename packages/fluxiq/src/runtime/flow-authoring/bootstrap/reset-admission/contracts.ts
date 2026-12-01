// A declaration as the reset admission's gate carries it. The admission itself went with the candidate build
// (t1114 B8b); the permission check and the step gaps still carry this shape.

import type { AutomationStudioSiteResetDeclared } from "../site-reset/index.ts";

/** A declaration as the gate carries it: its effect, its lasting classes and its control's tokens. */
export type AutomationStudioSiteResetAdmissionDeclared = Pick<AutomationStudioSiteResetDeclared, "effect" | "consequences" | "control">;
