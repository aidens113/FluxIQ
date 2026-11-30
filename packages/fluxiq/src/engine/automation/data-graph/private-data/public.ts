import { resultDataGraphOutputData } from "./output.ts";

/** Complete processed output is never an enumerable model/trace field. */
export const automationStudioResultDataGraphData = { of: resultDataGraphOutputData.of, inherit: resultDataGraphOutputData.inherit };
