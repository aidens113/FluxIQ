// Neutral, token-bounded presentation of complete processed JSON the host holds.
// Internal: consumers (model tools, completion feedback, both judges) import this
// directory; it is not a public package subpath.
export { createModelJsonPresenter } from "./presenter.ts";
export type {
  ModelJsonPresenter,
  ModelPresentationAuthority,
  ModelPresentationBudget,
  ModelPresentationCoverage,
  ModelPresentationEstimate,
  ModelPresentationMode,
  ModelPresentationNode,
  ModelPresentationNodeType,
  ModelPresentationOverflow,
  ModelPresentationRefusal,
  ModelPresentationRefused,
  ModelPresentationRequest,
  ModelPresentationResult,
  ModelPresentationShown,
  ModelPresentationSubject
} from "./types.ts";
export { modelViewResultPreview } from "./result-preview.ts";
export type {
  ModelViewResultColumnInput,
  ModelViewResultLeftOutGroup,
  ModelViewResultPreview
} from "./result-preview.ts";
export {
  MODEL_VIEW_ALLOWANCE_TOKENS,
  MODEL_VIEW_LEFT_OUT_SAID_TOKENS,
  MODEL_VIEW_PREVIEW_LEFT_OUT,
  MODEL_VIEW_PREVIEW_ROWS,
  modelViewFirst,
  modelViewAllowance,
  modelViewFirstAndLast,
  modelViewLast,
  modelViewLeftOutSaid,
  modelViewText,
  modelViewTokens
} from "./view-allowance.ts";
export type { ModelViewAllowance, ModelViewFit } from "./view-allowance.ts";
