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
