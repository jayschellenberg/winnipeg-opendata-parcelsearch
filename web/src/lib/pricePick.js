/*
 * "Around" one sale price: type a price, pick Exact / ±5% / ±10%, and the
 * Sale Price Min and Max boxes are filled in (Jason, 2026-12-22).
 *
 * Min and Max stay the source of truth, as the date boxes do for the date
 * presets: the search, the table filter, saved searches and shared links
 * read only those two. This is a quicker way to fill them.
 *
 * The Manitoba and Winnipeg apps each hold a copy; keep the two identical.
 */

/** "$350,000" / "350000" -> 350000; anything else, or not above 0 -> null. */
export function parsePriceText(text) {
  const s = String(text ?? '').replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

/** Bounds `pct` percent either side of a price, widened to whole dollars.
 *  Multiplies before dividing: 350000 * 1.1 is 385000.00000000006. */
export function priceAround(price, pct) {
  if (!pct) return { min: price, max: price };
  return {
    min: Math.floor((price * (100 - pct)) / 100),
    max: Math.ceil((price * (100 + pct)) / 100),
  };
}

/** Wire the row. Returns sync(), for callers that set Min/Max without
 *  firing an event. */
export function initPricePick({ price, low, high, buttons }) {
  if (!price || !low || !high) return () => {};
  const btns = [...buttons];
  const pctOf = (b) => Number(b.dataset.pricePct);
  let active = null;               // the pct now applied, or null

  const paint = () => {
    for (const b of btns) {
      const on = active === pctOf(b);
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  };

  /** Min/Max changed by hand, by Clear or by a saved search. */
  const sync = () => {
    const p = parsePriceText(price.value);
    if (active !== null) {
      const w = p === null ? null : priceAround(p, active);
      if (!w || low.value !== String(w.min) || high.value !== String(w.max)) {
        active = null;
      }
    }
    // Clear search empties Min and Max one at a time, so test this on its own.
    if (!low.value && !high.value) price.value = '';
    paint();
  };

  const fill = (min, max) => {
    // Both values before either event, so nothing filters on a half-set pair.
    low.value = min;
    high.value = max;
    for (const el of [low, high]) el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const apply = (pct) => {
    const p = parsePriceText(price.value);
    if (p === null) { price.focus(); return; }
    const w = priceAround(p, pct);
    active = pct;
    fill(String(w.min), String(w.max));
    paint();
  };

  for (const b of btns) b.addEventListener('click', () => apply(pctOf(b)));
  // 'change' (Enter or leaving the box), not 'input': re-filtering on every
  // digit of a price would empty the table on the way to the full number.
  price.addEventListener('change', () => {
    if (parsePriceText(price.value) !== null) { if (active !== null) apply(active); }
    else if (active !== null && !price.value.trim()) fill('', '');
  });
  price.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    apply(active ?? 0);
  });
  for (const el of [low, high]) {
    el.addEventListener('input', sync);
    el.addEventListener('change', sync);   // "Reset filters" fires only this
  }
  paint();
  return sync;
}
