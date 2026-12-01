/** The stable codes `defineEnvironment` and the action schema conversion fail with; each starts the error message. */
export const ENVIRONMENT_DEFINITION_ERROR_CODES = [
  "environment.invalid_id",
  "environment.invalid_title",
  "environment.invalid_runtime",
  "environment.invalid_attribute",
  "environment.invalid_weight",
  "environment.invalid_compare",
  "environment.invalid_model_format",
  "environment.empty_id_from",
  "environment.undeclared_id_attribute",
  "environment.invalid_threshold",
  "environment.invalid_action_name",
  "environment.invalid_action",
  "environment.invalid_params",
  "environment.invalid_returns",
  "environment.invalid_lasting",
  "environment.unsupported_param",
  "environment.invalid_scope",
  "environment.invalid_guidance",
  "environment.invalid_words"
] as const;

export type EnvironmentDefinitionErrorCode = (typeof ENVIRONMENT_DEFINITION_ERROR_CODES)[number];
