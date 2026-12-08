// Barrel for the first-party HTTP hand-off handler (A2): Core POSTs a need to a developer's own
// endpoint, signed, and waits until a deadline for the answer by a signed callback. A missed
// deadline passes the need on. The callback's settle and Node listener, the in-process hand-off
// records, the endpoint guard and the guarded transport are exported for the engine to mount.
export type { AutomationStudioHttpNeedHandlerDeps, AutomationStudioHttpNeedHandlerRegistration } from "./types.ts";
export type { HandOffAnswer } from "./answer.ts";
export type { HandOffCallbackAnswer, HandOffCallbackInput } from "./callback/index.ts";
export type { HandOffAuthentication, HandOffOpenInput, HandOffOpened, HandOffSettlement } from "./hand-offs/index.ts";
export type { HandOffReply, HandOffSend, HandOffSendRequest } from "./send/index.ts";
export type { HandOffBlockedClass, HandOffLookup, HandOffRefusal, HandOffRefusalCode } from "./address/index.ts";
export { automationStudioHttpNeedHandler } from "./need-handler.ts";
export { automationStudioHttpNeedHandlerFactory } from "./need-handler-factory.ts";
export { AUTOMATION_STUDIO_HAND_OFF_PATH_PREFIX, automationStudioHandOffOutcomeListener, automationStudioHandOffOutcomePath, settleAutomationStudioHandOff } from "./callback/index.ts";
export { AutomationStudioHandOffs } from "./hand-offs/index.ts";
export { createGuardedHandOffSend } from "./send/index.ts";
export { HandOffRefusalError, handOffBlockedClass, resolveHandOffTarget } from "./address/index.ts";
export { handOffSignatureHeader, verifyHandOffSignature } from "./signature/index.ts";
