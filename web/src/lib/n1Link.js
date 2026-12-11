/*
 * N1 IDs as links to the record in Report Writer (LightBox), for table cells
 * such as the Sales history popup's N1 ID column.
 *
 * A value can hold MORE than one id: the MAO<->N1 crosswalk records
 * "19035; 19036" where one sale matched two N1 records. Each all-digit id
 * becomes its own link (a URL addresses one record); anything else is kept
 * as plain text rather than guessed at. Because only digits are ever appended
 * to the fixed base, the URL is safe by construction.
 *
 * `doc` is injected so the tests can run under node with a stub document.
 */

export const N1_EDIT_URL_BASE = 'https://reportwriter.lightboxre.com/Parcel/Edit/General/';

/** @returns {string|null} the Report Writer URL for one id, or null if it is not all digits */
export function n1EditUrl(id) {
  const t = id == null ? '' : String(id).trim();
  return /^\d+$/.test(t) ? N1_EDIT_URL_BASE + t : null;
}

/**
 * Fill `parent` with the N1 value: one link per id, "; " between them.
 * Empty values render as an em dash.
 * @param {Document} doc
 * @param {HTMLElement} parent
 * @param {string|number|null} value
 */
export function appendN1Links(doc, parent, value) {
  const raw = value == null ? '' : String(value).trim();
  if (!raw) {
    parent.appendChild(doc.createTextNode('—'));
    return;
  }
  const parts = raw.split(/[;,]/).map((t) => t.trim()).filter(Boolean);
  parts.forEach((id, i) => {
    if (i > 0) parent.appendChild(doc.createTextNode('; '));
    const url = n1EditUrl(id);
    if (!url) {
      parent.appendChild(doc.createTextNode(id));
      return;
    }
    const a = doc.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.title = `Open N1 record ${id} in Report Writer`;
    a.textContent = id;
    parent.appendChild(a);
  });
}
