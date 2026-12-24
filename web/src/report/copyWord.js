// SHARED FILE: kept byte-identical between the Winnipeg and Manitoba apps
// (web/src/report/copyWord.js in each; reportShared.test.js checks).
//
// "Copy for Word" on the preliminary report: the whole report from the
// toolbar, or one section from the Copy button beside its heading. The page is
// re-written as plain Word-friendly HTML, because Word ignores the page's
// stylesheet and has no grid layout. Headings are copied as bold text, not
// heading styles, so a paste never adds entries to a table of contents.

const FONT = "font-family:Calibri,sans-serif;font-size:10.5pt;color:#000";
const P = `margin:0 0 6pt;${FONT}`;
const NOTE = 'margin:3pt 0 6pt;font-family:Calibri,sans-serif;font-size:8.5pt;color:#595959';
const HEAD = { H1: 'font-size:16pt;margin:0 0 4pt', H2: 'font-size:13pt;margin:12pt 0 4pt', H3: 'font-size:11pt;margin:8pt 0 3pt' };
const CELL = 'border:1px solid #bfbfbf;padding:2pt 5pt;vertical-align:top;font-family:Calibri,sans-serif;font-size:9.5pt;color:#000';
/** Own paragraph with no spacing: otherwise Word adds its Normal spacing to every row. */
const inCell = (html, align = 'left') => `<p style="margin:0;text-align:${align};font-family:Calibri,sans-serif;font-size:9.5pt;color:#000">${html}</p>`;
/** Short entries such as "Not checked" stay on one line. */
const hold = (n) => (text(n).length <= 14 ? ' nowrap' : '');
const TABLE = '<table cellspacing="0" cellpadding="0" width="100%" style="border-collapse:collapse;width:100%">';
const GAP = '<p style="margin:0;font-size:4pt">&nbsp;</p>';
/** Widest picture, in CSS pixels: 6.5 in, the text width of a Letter page. */
export const MAX_IMG_PX = 624;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tag = (n) => String(n.tagName || '').toUpperCase();
const has = (n, c) => String(n.getAttribute?.('class') || '').split(/\s+/).includes(c);
const kids = (n) => [...(n.childNodes || [])];
const elems = (n) => kids(n).filter((k) => k.nodeType === 1);
const skipped = (n) => n.nodeType !== 3 && (n.nodeType !== 1 || n.hidden || ['BUTTON', 'STYLE', 'SCRIPT'].includes(tag(n))
  || has(n, 'rp-status') || has(n, 'rp-kicker') || has(n, 'rp-map'));
const squash = (s) => s.replace(/\s+/g, ' ');

function inline(n) {
  if (skipped(n)) return '';
  if (n.nodeType === 3) return esc(squash(n.textContent));
  const t = tag(n);
  if (t === 'BR') return '<br>';
  const inner = kids(n).map(inline).join('');
  if (t === 'STRONG' || t === 'B') return `<b>${inner}</b>`;
  if (t === 'A' && /^https?:/.test(n.getAttribute('href') || '')) return `<a href="${esc(n.getAttribute('href'))}">${inner}</a>`;
  return inner;
}
function inlineText(n) {
  if (skipped(n)) return '';
  if (n.nodeType === 3) return squash(n.textContent);
  return tag(n) === 'BR' ? '; ' : kids(n).map(inlineText).join('');
}
const text = (n) => squash(inlineText(n)).trim();

/** [label, value] pairs. A row that is only an "Open" link has no use on paper. */
function dlRows(dl) {
  const rows = [];
  let dt = null;
  for (const k of elems(dl)) {
    if (tag(k) === 'DT') dt = k;
    else if (dt) {
      const real = kids(k).filter((c) => c.nodeType === 1 || String(c.textContent).trim());
      if (!(real.length === 1 && real[0].nodeType === 1 && tag(real[0]) === 'A')) rows.push([dt, k]);
      dt = null;
    }
  }
  return rows;
}
/** Rows as { cells, head }; head marks the rows of a <thead>. */
const tableRows = (n, head = false) => elems(n).flatMap((k) => (tag(k) === 'TR' ? [{ cells: elems(k), head }] : tableRows(k, tag(k) === 'THEAD')));

/** Blocks as [{ html, text }]. `pictures` maps an <img> or <svg> to { src, w, h }. */
function blocks(n, pictures) {
  if (skipped(n)) return [];
  if (n.nodeType === 3) return n.textContent.trim() ? [{ html: `<p style="${P}">${esc(squash(n.textContent))}</p>`, text: squash(n.textContent).trim() }] : [];
  const t = tag(n);
  if (HEAD[t]) return [{ html: `<p style="font-family:Calibri,sans-serif;color:#000;${HEAD[t]};page-break-after:avoid"><b>${inline(n).trim()}</b></p>`, text: `\n${text(n)}` }];
  if (t === 'P' || t === 'FIGCAPTION' || t === 'FOOTER') {
    const small = ['rp-note', 'rp-meta', 'rp-disclaimer'].some((c) => has(n, c));
    const body = inline(n).trim();
    return body ? [{ html: `<p style="${small ? NOTE : P}">${body}</p>`, text: text(n) }] : [];
  }
  if (t === 'UL') {
    const li = elems(n);
    return [{ html: `<ul style="margin:0 0 6pt">${li.map((k) => `<li style="font-family:Calibri,sans-serif;font-size:9.5pt;color:#000">${inline(k).trim()}</li>`).join('')}</ul>`, text: li.map((k) => `- ${text(k)}`).join('\n') }];
  }
  if (t === 'DL') {
    const rows = dlRows(n);
    if (!rows.length) return [];
    return [{
      html: `${TABLE}${rows.map(([a, b]) => `<tr><td width="32%" style="${CELL};width:32%">${inCell(inline(a).trim())}</td><td style="${CELL}">${inCell(inline(b).trim())}</td></tr>`).join('')}</table>${GAP}`,
      text: rows.map(([a, b]) => `${text(a)}\t${text(b)}`).join('\n'),
    }];
  }
  if (t === 'TABLE') {
    const rows = tableRows(n);
    const right = has(n, 'rp-census');
    const html = rows.map(({ cells, head }) => `<tr>${cells.map((c, i) => {
        const style = `${CELL}${head ? ';background:#f2f2f2' : ''}`;
        const body = inline(c).trim() || '&nbsp;';
        return `<td${hold(c)}${right && i ? ' align="right"' : ''} style="${style}">${inCell(head ? `<b>${body}</b>` : body, right && i ? 'right' : 'left')}</td>`;
      }).join('')}</tr>`).join('');
    return [{ html: `${TABLE}${html}</table>${GAP}`, text: rows.map(({ cells }) => cells.map(text).join('\t')).join('\n') }];
  }
  if (t === 'IMG' || t === 'SVG') {
    const pic = pictures?.get(n);
    if (!pic) return [];
    const alt = n.getAttribute('alt') || n.getAttribute('aria-label') || '';
    return [{ html: `<p style="margin:0 0 4pt"><img src="${esc(pic.src)}" width="${pic.w}" height="${pic.h}" alt="${esc(alt)}"></p>`, text: '' }];
  }
  return kids(n).flatMap((k) => blocks(k, pictures));
}

/** { html, text } for the clipboard, from any part of the report page. */
export function toWord(nodes, pictures) {
  const all = nodes.flatMap((n) => blocks(n, pictures));
  return {
    html: `<html><body>${all.map((b) => b.html).join('')}</body></html>`,
    text: all.map((b) => b.text).filter(Boolean).join('\n').trim(),
  };
}

/** Width and height scaled down (never up) to the page's text width. */
export function fitWidth(w, h, max = MAX_IMG_PX) {
  const k = Math.min(1, max / w);
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('picture did not load'));
    img.src = src;
  });
}

/** Redraw at up to twice its size on the page, on white. */
function redraw(img, size, type) {
  const c = document.createElement('canvas');
  c.width = size.w * 2; c.height = size.h * 2;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return { src: c.toDataURL(type, 0.9), ...size };
}

async function takePictures(nodes) {
  const pictures = new Map();
  for (const el of nodes.flatMap((n) => [...n.querySelectorAll('img, svg')])) {
    try {
      if (tag(el) === 'IMG') {
        await el.decode();
        pictures.set(el, redraw(el, fitWidth(el.naturalWidth, el.naturalHeight), 'image/jpeg'));
      } else {
        const box = el.getBoundingClientRect();
        const copy = el.cloneNode(true);
        copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        copy.setAttribute('width', box.width);
        copy.setAttribute('height', box.height);
        copy.setAttribute('style', `font-family:Calibri,sans-serif;color:${getComputedStyle(el).color}`);
        const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`);
        pictures.set(el, redraw(img, fitWidth(box.width, box.height), 'image/png'));
      }
    } catch (err) { console.warn('picture left out of the copy', err); }
  }
  return pictures;
}

async function copy(nodes) {
  const made = takePictures(nodes).then((pics) => toWord(nodes, pics));
  const blob = (type, key) => made.then((m) => new Blob([m[key]], { type }));
  // Promises, not finished text: the browser only allows a copy that starts
  // within the click itself.
  await navigator.clipboard.write([new ClipboardItem({ 'text/html': blob('text/html', 'html'), 'text/plain': blob('text/plain', 'text') })]);
}

function wire(button, nodes) {
  const label = button.textContent;
  let timer = null;
  button.addEventListener('click', async () => {
    clearTimeout(timer);
    const list = nodes();
    const noMap = list.some((n) => n.querySelector('.rp-map'));
    let done;
    try {
      await copy(list);
      done = noMap ? 'Copied without the map (still drawing)' : 'Copied';
    } catch (err) {
      console.warn('copy failed', err);
      done = 'Copy failed. Click the page and try again';
    }
    button.textContent = done;
    timer = setTimeout(() => { button.textContent = label; }, done === 'Copied' ? 2000 : 6000);
  });
}

/** Turn the copy buttons on. Call once, when the report has finished loading. */
export function enableCopy() {
  const all = document.getElementById('rp-copy');
  if (!all) return;
  wire(all, () => [document.querySelector('.rp-page')]);
  all.disabled = false;
  const add = (host, title, node) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rp-copy';
    b.textContent = 'Copy';
    b.setAttribute('aria-live', 'polite');
    b.title = `Copy ${title} to paste into Word`;
    host.append(b);
    wire(b, () => [node]);
  };
  for (const s of document.querySelectorAll('.rp-page section:not([hidden])')) {
    const h = s.querySelector('h2');
    if (h) add(h, `"${h.textContent}"`, s);
  }
  const fig = document.querySelector('.rp-figure');
  if (fig) add(fig, 'the map', fig);
}
