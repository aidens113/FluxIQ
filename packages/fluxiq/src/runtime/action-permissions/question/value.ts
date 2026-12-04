/** One value an act is made with, by its parameter's name: the value as text, or why a person is not shown it (it is not theirs or the model's to read, or it exists only when the act is made). */
export type AutomationStudioActionQuestionValue = { name: string; value: string } | { name: string; left: "private" | "later" };
