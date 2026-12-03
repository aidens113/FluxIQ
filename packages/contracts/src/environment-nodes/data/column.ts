import type { AutomationStudioRecordFieldMark, AutomationStudioRecordSemanticType, AutomationStudioRecordValueType } from "../../record-sets/index.ts";

/**
 * One column of a data result, as the client declares it. A column is shown to
 * the model unless it is `hidden`, `secret`, or read from an attribute the
 * environment does not show; a column the rows hold and the result does not
 * declare is kept and never shown.
 */
export type EnvironmentDataColumn = {
  /** The key the rows hold it by. Any text: Core writes its own column id from it where it cannot be one. */
  key: string;
  /** What a person calls it; `key` where absent. */
  label?: string;
  /** The type of its values. Core keeps it only where every value has that type, so no row is refused for one value. */
  valueType?: AutomationStudioRecordValueType;
  semanticType?: AutomationStudioRecordSemanticType;
  /** This column describes a mark on its row. */
  mark?: AutomationStudioRecordFieldMark;
  /** The declared attribute it was read from: the column is shown only where the environment shows that attribute. */
  attribute?: string;
  /** Its values are environment nodes (`EnvironmentDataNode`): the items the rows were read from, which a later step can act on. */
  node?: true;
  /** One of the columns that tell one row from another. */
  identifies?: true;
  /** Kept with the captured rows, never shown to a model. */
  hidden?: true;
  /** Secret: its values never leave the client, and Core drops any it receives. */
  secret?: true;
};
