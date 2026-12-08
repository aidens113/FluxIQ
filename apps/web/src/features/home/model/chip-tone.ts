import type { StatusTone } from "../../panel-kit";
import type { HomeTone } from "./types";

/** How a result's tone reads as the kit's status chip tone. */
export function chipTone(tone: HomeTone): StatusTone {
  return tone === "bad" ? "danger" : tone;
}
