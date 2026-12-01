/** Declared node port and exact JSON Pointer into logical records AFTER sealed read selection, when proven. */
export type AutomationStudioSourceCapturedOutputBinding = {
  outputId: string;
  resultPath?: string;
  sourcePath?: string;
  state: "bound" | "unavailable";
};
