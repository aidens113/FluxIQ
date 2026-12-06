import type { AutomationStudioLlmDiagnosisFields } from "../../llm/index.ts";
import type { AutomationStudioResultVerdictBasis, AutomationStudioRunResultSummary } from "../contracts/index.ts";
import type { AutomationStudioRequestWording } from "../request-rows/index.ts";

export type AutomationStudioResultVerdictInput = {
  summary: AutomationStudioRunResultSummary;
  /** Optional full summary (carrying `columnLabels`, `reads`, `resultEvidence`) used to resolve derived/aliased yes citations. */
  citationSummary?: (AutomationStudioRunResultSummary & { columnLabels?: Record<string, string> | undefined }) | undefined;
  /** The diagnosis fields the verification call returned, when it returned any. */
  diagnosis?: AutomationStudioLlmDiagnosisFields | undefined;
  /**
   * The reply's own prose summary, read only as the judgement's advice and only
   * where `diagnosis.changed` gave none.
   *
   * It is the field a model fills without being told which of them to fill, so a
   * judgement that put its whole reading in the summary is not thrown away for
   * having chosen the wrong box. Nothing is required of it: absent, empty or
   * unusable, the refutation stands on Core's own findings.
   */
  summaryText?: string | undefined;
  /** How the verdict was reached: `model` when a reply arrived, otherwise why not. */
  basis: Exclude<AutomationStudioResultVerdictBasis, "core_observation" | "model_disagreed" | "model_unconfirmed">;
  /**
   * The diagnostic code of a call that did not come back usable. Codes only,
   * never a message. Kept on the verification as `failureCode`; the reason a
   * person reads says what happened in words instead.
   */
  failureCode?: string | undefined;
  /**
   * The request as the judge read it (`request-rows/request-wording.ts`): where
   * given, a yes over a row a condition alone left out has to quote, beside
   * that row, the request's own words that exclude it (header, t515). Absent,
   * a yes is read as before.
   */
  wording?: AutomationStudioRequestWording | undefined;
  /**
   * A yes must stand on the rows the result holds (`../cited-yes/records-yes.ts`, t875): set by the judge of an attempt
   * with no Flow, which can ask again. A yes that cites no stored row while rows are held, does not say whether records
   * are asked, or counts other records than the rows held is `unsure` (`yesCitationRefuted`). Absent, a yes is read as before.
   */
  yesOnRows?: true | undefined;
  /**
   * The columns of the table the request names, where Core's reader was sure of them (the answer contract). With
   * `yesOnRows`, a yes over rows that hold none under one of them, or that says no records are asked, is refused
   * (`../cited-yes/records-yes.ts`, t1032). Absent, nothing is asked of the rows' columns.
   */
  askedColumns?: readonly string[] | undefined;
  /**
   * The completion gave a prose `answerText` with explicit `processing: { process: null }` and no named table
   * columns, so an incidental scalar read row must not reject a grounded judge "yes" via tabular `citationsNotMatched`.
   */
  proseAnswer?: true | undefined;
};
