/*
 * Clear, when there are kept parcels (Jason, 2026-12-14): Clear reloads the
 * page, which used to take the Kept parcels list with it behind the
 * browser's vague "Leave site?" prompt. Now Clear asks which is meant:
 * the search alone, or the search and the kept list.
 *
 * Two halves:
 *   askClearChoice(n)  the question, as a <dialog>
 *   stashKept / restoreKept  the hand-over that carries the list across
 *       the reload when the answer is "search only"
 *
 * The list stays "this visit only" (lib/keptParcels.js): the stash is one
 * sessionStorage entry, read back and deleted on the very next load. The
 * outlines are not stashed; main.js fetches them again, the same way it
 * does for a popup Keep.
 *
 * The same file serves the Winnipeg and Manitoba apps; only the item
 * fields differ, and they pass through untouched.
 */

export const KEPT_CARRY_KEY = 'keptParcels.carry';

/**
 * Save the kept list for the next page load.
 * @param {Storage} storage
 * @param {{list: () => Array<Object>}} cart
 * @returns {boolean} whether it was saved
 */
export function stashKept(storage, cart) {
  try {
    const items = cart.list().map(({ geometry: _geometry, ...rest }) => rest);
    if (!items.length) return false;
    storage.setItem(KEPT_CARRY_KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

/**
 * Put a stashed list back into the cart. One use: the entry is deleted
 * whether or not it could be read.
 * @param {Storage} storage
 * @param {{add: (list: Array<Object>) => number}} cart
 * @returns {number} how many parcels came back
 */
export function restoreKept(storage, cart) {
  let raw;
  try {
    raw = storage.getItem(KEPT_CARRY_KEY);
    storage.removeItem(KEPT_CARRY_KEY);
  } catch {
    return 0;
  }
  if (!raw) return 0;
  try {
    const items = JSON.parse(raw);
    return Array.isArray(items) ? cart.add(items) : 0;
  } catch {
    return 0;
  }
}

let pending = null;

/**
 * Ask what Clear should clear.
 * @param {number} n how many parcels are kept
 * @returns {Promise<'search'|'all'|null>} null = cancelled
 */
export function askClearChoice(n) {
  if (pending) return pending;
  pending = new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'clear-choice-modal';
    dlg.setAttribute('aria-labelledby', 'clear-choice-title');

    const h = document.createElement('h2');
    h.id = 'clear-choice-title';
    h.className = 'clear-choice-title';
    h.textContent = 'Clear what?';

    const p = document.createElement('p');
    p.className = 'clear-choice-text';
    p.textContent = n === 1
      ? 'There is 1 parcel in Kept parcels.'
      : `There are ${n} parcels in Kept parcels.`;

    const actions = document.createElement('div');
    actions.className = 'clear-choice-actions';
    const btn = (label, value, cls, title) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.choice = value;
      if (cls) b.className = cls;
      if (title) b.title = title;
      b.addEventListener('click', () => dlg.close(value));
      actions.appendChild(b);
      return b;
    };
    const first = btn('Clear search only', 'search', '',
      'Reset the search, results and map. Kept parcels stay.');
    btn('Clear search and kept parcels', 'all', 'danger',
      'Reset everything, including the Kept parcels list.');
    btn('Cancel', '', 'secondary', 'Leave everything as it is');

    dlg.append(h, p, actions);
    dlg.addEventListener('close', () => {
      const v = dlg.returnValue;
      dlg.remove();
      pending = null;
      resolve(v === 'search' || v === 'all' ? v : null);
    });
    document.body.appendChild(dlg);
    dlg.returnValue = '';
    dlg.showModal();
    first.focus();
  });
  return pending;
}
