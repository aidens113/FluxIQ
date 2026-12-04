// The bound on what one attempt's client may report about layers over the page (t1131 H-4).
//
// A client's reply is read before anything of it is kept, and Core keeps a closed layer's words
// and the obstruction's names whole (a model sees them only through the token allowance, never
// a count of layers or a length of words). Only the gateway's frame size bounded how much of
// that one attempt could carry into its trace, which is stored, withheld and read again with the
// run. This is the bound on it: a size in bytes of what one attempt keeps of what its dispatches
// report as `clearedLayers` and `obstruction`, together. It is a wire bound, not a view limit, and it is
// far above anything a page's layers need; below it every layer and name is kept whole, and
// past it the part that does not fit is refused whole, never cut: the attempt stores the code and
// the part's size in its place (`./read.ts`), and the run says so in plain words.

/** The most bytes of layer reports (as JSON) one attempt keeps, the code a part refused past it is stored with, and the words for each part. */
export const AUTOMATION_STUDIO_LAYERS_REPORT = Object.freeze({
  maxBytes: 1_048_576,
  code: "executor.layers_report_too_large",
  said: Object.freeze({
    clearedLayers: "More was reported about what was closed over this step's target than one step can keep, so that list was left out and only its size was kept. The step itself ran as it did.",
    obstruction: "More was reported about what stood over this step's target than one step can keep, so it was left out and only its size was kept. The step itself ran as it did."
  })
});
