// Barrel for the columns an instruction names.
//
// There is no check of whether the Flow a build wrote could answer the instruction, and no reader of
// whether the instruction asks for rows: both matched English words in the person's sentence (t1144).
// Whether a task asks for rows is the model's declaration (`core.set_result_processing`).
//
// `instruction-columns.ts` is published, because the columns an instruction
// names are read once and used twice: in the build's authoring, which declares
// them as the schema of an extraction whose author declared none
// (`../authoring/instruction-record-columns.ts`), and by the result's judge. A second reader
// of the same words is how the two would come to disagree.
export * from "./instruction-columns.ts";
