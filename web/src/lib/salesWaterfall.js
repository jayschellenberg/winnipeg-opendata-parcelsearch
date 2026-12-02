/*
 * The filter waterfall for Sales Analysis (ported from the Manitoba app,
 * 2026-12-02): how many SALES each filter took out, in the order the filters
 * run, from the loaded CSV down to what the grid shows. The land template
 * draws the same thing for its CMS, and it answers the question a thin comp
 * set always raises: which control removed the sales I expected?
 *
 * WINNIPEG DIFFERENCE: Manitoba's filter pass is one loop that stamps each
 * row with the step that dropped it (buildSalesWaterfall there). Winnipeg's
 * runs as a chain of `.filter` calls in two stages, the pre-join cuts over
 * sale records and the post-join cuts over parcel features, so this records
 * the chain as it goes instead: after each step, how many distinct sales
 * (instrument numbers) are left. A multi-parcel sale is therefore counted as
 * gone at the step that removed its LAST parcel, which is the rule
 * Manitoba's version applies.
 *
 * Pure: no DOM, no app imports.
 */

/**
 * `idOf(item)` names the sale an item belongs to (null = the item is its own
 * sale). `start(items)` takes the loaded set; each `step(label, items)` the
 * set left after that filter. Steps that removed nothing are not listed.
 */
export function createSalesWaterfall(idOf) {
  const distinct = (items) => {
    const ids = new Set();
    (items || []).forEach((it, i) => {
      const id = idOf(it);
      ids.add(id == null || id === '' ? `row:${i}` : String(id));
    });
    return ids.size;
  };
  let loaded = null;
  let left = null;
  const steps = [];
  return {
    start(items) {
      loaded = distinct(items);
      left = loaded;
      steps.length = 0;
    },
    step(label, items) {
      if (left == null) return;
      const n = distinct(items);
      if (n < left) steps.push({ label, removed: left - n, remaining: n });
      left = n;
    },
    result() {
      return loaded == null ? null : { loaded, steps: steps.map((s) => ({ ...s })), remaining: left };
    },
  };
}

/** The sale id of a pre-join sale record or a post-join feature. */
export function waterfallSaleId(item) {
  return item?.instrument ?? item?.properties?._saleInstrument ?? null;
}
