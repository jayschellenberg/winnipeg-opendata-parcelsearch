/*
 * The SABRE Sales Database panel on the Sales Analysis tab.
 *
 * A thin DOM driver over lib/salesStore.js (IndexedDB + directory
 * handle) and lib/salesDbMerge.js (pure merge). The one integration
 * seam with the rest of the app is onLoad({ name, text }) — the same
 * contract handleSalesUpload() already accepts from a file drop, so the
 * database is just another way to hand the existing pipeline a CSV.
 *
 * Ported from the Manitoba site's salesDbPanel minus the municipality
 * machinery (Winnipeg is one municipality; the unit here is the export
 * FILE). One behavioural difference from MB, on purpose: Search always
 * merges the whole archive — the Sale-date range narrows what SHOWS,
 * live, via the existing pre-join date filter, so there is no stale
 * date-window state to nag about. The only nag is "files changed on
 * disk — Reload".
 *
 * SABRE is subscriber data: everything stays in this browser. See the
 * privacy header in lib/salesStore.js.
 */

import {
  salesDbAvailable, requestPersistence, fsAccessSupported,
  pickSalesDirectory, getSavedDirectory, directoryPermission,
  importFromDirectory, importFromFileList, checkForUpdates,
  clearSales, listFiles, buildMergedCsv, describeImport, freshnessBySource,
} from './lib/salesStore.js';
import { dateLabel } from './lib/dataStatus.js';

const fmtN = (n) => Number(n || 0).toLocaleString('en-CA');
/** "Nov 30, 10:39" -- a file save or import time, local, 24-hour ("a.m." ends in a period and doubled every sentence it closed). */
const fmtStamp = (ms) => {
  const d = new Date(ms);
  return Number.isFinite(d.getTime())
    ? d.toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    : '';
};

export function initSalesDbPanel({ onLoad, setStatus, getDateWindow, getPriceWindow } = {}) {
  const $panel = document.getElementById('sales-db');
  if (!$panel || !salesDbAvailable()) return { refresh: () => {} };

  const $status = document.getElementById('sales-db-status');
  const $empty = document.getElementById('sales-db-empty');
  const $ready = document.getElementById('sales-db-ready');
  const $import = document.getElementById('sales-db-import');
  const $folderInput = document.getElementById('sales-db-folder-input');
  // No File System Access (Safari, Firefox, every phone): the fallback is
  // the multi-file <input>, so the button must not promise a folder. Same
  // import, no auto-refresh.
  if ($import && !fsAccessSupported()) {
    $import.textContent = 'Choose export files…';
    $import.title = 'Select every SABRE export CSV from the export folder';
    const hint = document.getElementById('sales-db-nofs-hint');
    if (hint) hint.hidden = false;
  }
  const $load = document.getElementById('sales-db-load');
  const $refresh = document.getElementById('sales-db-refresh');
  const $forget = document.getElementById('sales-db-forget');
  const $coverage = document.getElementById('sales-db-coverage');
  const $update = document.getElementById('sales-db-update');
  const $daterangeHint = document.getElementById('sales-db-daterange-hint');

  /** Is a date range or a sale price set? Either one trims the parcels
   *  Search has to fetch, so either silences the whole-archive warning. */
  const hasLimit = () => {
    const { from, to } = getDateWindow?.() || {};
    const { min, max } = getPriceWindow?.() || {};
    return [from, to, min, max].some((v) => String(v ?? '').trim() !== '');
  };
  const $coverageModal = document.getElementById('sales-db-coverage-modal');
  const $coverageClose = document.getElementById('sales-db-coverage-close');
  const $coverageSummary = document.getElementById('sales-db-coverage-summary');
  const $coverageRows = document.getElementById('sales-db-coverage-rows');

  const say = (msg) => { try { setStatus?.(msg); } catch { /* status line is best-effort */ } };

  // Open/collapse steering is a DEFAULT, not a lockout: once the user
  // works the disclosure themselves, stop driving it. `steering` marks
  // our own programmatic toggles so they don't count as the user's.
  let manualTouched = false;
  let steering = false;
  $panel.addEventListener('toggle', () => { if (!steering) manualTouched = true; });
  function steerOpen(open) {
    if (manualTouched) return;
    steering = true;
    $panel.open = open;
    steering = false;
  }

  function setUpdateNote(msg, { stale = false } = {}) {
    if (!$update) return;
    $update.textContent = msg || '';
    $update.classList.toggle('is-stale', !!stale);
    $update.hidden = !msg;
  }

  /**
   * How current each source is, as of today.
   *
   * Reported PER SOURCE rather than as one archive figure: SABRE and the
   * MLS export refresh on their own cadences, and a current MLS dump
   * sitting beside a SABRE pull three months stale must not read as
   * "everything is up to date". Days-behind is spelled out because a
   * date alone makes the reader do the arithmetic.
   */
  async function renderFreshness() {
    const el = document.getElementById('sales-db-freshness');
    if (!el) return;
    const sources = await freshnessBySource().catch(() => []);
    if (!sources.length) { el.textContent = ''; el.hidden = true; return; }
    const todayMs = Date.parse(new Date().toISOString().slice(0, 10));
    el.textContent = '';
    for (const s of sources) {
      const row = document.createElement('span');
      row.className = 'sales-db-fresh-item';
      if (!s.newest) {
        row.textContent = `${s.source}: no dated sales`;
        row.classList.add('is-stale');
      } else {
        const days = Math.round((todayMs - Date.parse(s.newest)) / 86_400_000);
        row.textContent = `${s.source}: latest sale ${dateLabel(s.newest)} (${days}d ago)`;
        // 45 days is about the point where the next pull is overdue
        // rather than merely pending, given SABRE's own recording lag.
        if (days > 45) row.classList.add('is-stale');
        row.title = `${s.files} file${s.files === 1 ? '' : 's'}, ${fmtN(s.rows)} rows, `
          + `covering ${s.oldest ? dateLabel(s.oldest) : '—'} to ${dateLabel(s.newest)}.`;
      }
      el.appendChild(row);
    }
    el.hidden = false;
  }

  async function render() {
    const info = await describeImport().catch(() => ({ present: false }));
    const connected = info.present;
    if ($empty) $empty.hidden = connected;
    if ($ready) $ready.hidden = !connected;
    // Search now sits outside this block, on the pre-search divider row, so
    // it is no longer hidden along with $ready when nothing is connected.
    // Disabled rather than hidden on purpose: the row keeps its shape, and a
    // greyed button with a reason is easier to act on than one that is not
    // there. Re-enabling is this function's job on every render, so a
    // connect or disconnect anywhere keeps it honest.
    if ($load) {
      $load.disabled = !connected;
      $load.title = connected
        ? 'Load every sale in the connected export folder that falls inside the filters above.'
        : 'Connect the SABRE export folder above first.';
    }
    if ($status) {
      // Collapsed by default now, so this line is usually the ONLY thing
      // the panel says — and the question it has to answer is "is my
      // archive current?". Row and file counts cannot answer that; the
      // newest sale date can, and a stale one is visible at a glance
      // without opening anything (Jason, 2026-09-16). The oldest date sits
      // beside it so the full span of the archive is readable too
      // (Jason, 2026-10-01).
      const hasRange = !!(info.minSaleDate || info.maxSaleDate);
      const range = hasRange
        ? `${info.minSaleDate ? dateLabel(info.minSaleDate) : '—'} → ${info.maxSaleDate ? dateLabel(info.maxSaleDate) : '—'}`
        : '';
      // Counts and range are separate unbreakable chunks so a narrow
      // sidebar wraps the range onto its own line instead of overflowing.
      $status.textContent = '';
      // "File saved" answers the question a Reload raises -- did this
      // browser get the latest publish? -- which the sale dates cannot:
      // they barely move between two publishes on the same morning.
      const saved = info.newestFileMs ? fmtStamp(info.newestFileMs) : '';
      const chunks = connected
        ? [`${fmtN(info.files)} file${info.files === 1 ? '' : 's'} · ${fmtN(info.rows)} rows`,
          ...(hasRange ? [`· ${range}`] : []),
          ...(saved ? [`· file saved ${saved}`] : [])]
        : ['Not connected'];
      chunks.forEach((text, i) => {
        if (i) $status.append(' ');
        const part = document.createElement('span');
        part.className = 'sales-db-status-part';
        part.textContent = text;
        $status.append(part);
      });
      const loaded = info.imported_at ? fmtStamp(Date.parse(info.imported_at)) : '';
      $status.title = connected
        ? [hasRange ? `Sales in the connected export folder run ${range}.` : '',
          saved ? `Newest file saved ${saved}.` : '',
          loaded ? `Read into this browser ${loaded}.` : '',
          'Open Coverage for the per-file ranges.'].filter(Boolean).join(' ')
        : '';
    }
    if (connected && $daterangeHint) {
      $daterangeHint.hidden = hasLimit();
    }
    // Collapsed by default, connected or not. This is setup, and the one
    // fact worth seeing every session is already on the summary line
    // above. steerOpen still honours a manual open — it gives up the
    // moment the user works the disclosure themselves.
    steerOpen(false);
    renderFreshness();
    return info;
  }

  // The busy/done/failed state is shown INSIDE the panel, beside the
  // button that started it. It used to go only to the page status line,
  // which sits elsewhere, so a Reload looked like a button that did nothing.
  async function runImport(work, busyLabel, { button } = {}) {
    setUpdateNote(busyLabel);
    say(busyLabel);
    const label = button?.textContent;
    if (button) { button.disabled = true; button.textContent = '⏳ Reading…'; }
    try {
      const summary = await work();
      await requestPersistence();   // after a successful import, when browsers actually grant it
      const info = await render();
      const bits = [`${fmtN(summary.imported)} imported`];
      if (summary.skipped) bits.push(`${fmtN(summary.skipped)} unchanged`);
      if (summary.ignored) bits.push(`${fmtN(summary.ignored)} non-SABRE file${summary.ignored === 1 ? '' : 's'} ignored`);
      say(`SABRE database: ${bits.join(', ')} — ${fmtN(summary.rows)} rows on hand.`);
      const saved = info?.newestFileMs ? ` from the file saved ${fmtStamp(info.newestFileMs)}` : '';
      // The grid is not re-run here: Search does that, with the filters the
      // user has set. Said out loud, or a Reload that worked still looks
      // like one that didn't.
      setUpdateNote(`✓ Updated at ${fmtStamp(Date.now())} — ${fmtN(info?.rows ?? summary.rows)} rows${saved}. `
        + 'Click Search to see the updated sales.');
      return summary;
    } catch (err) {
      if (err?.name === 'AbortError') { say('Folder pick cancelled.'); setUpdateNote(''); return null; }
      const msg = `SABRE import failed: ${err?.message || err}`;
      say(msg);
      setUpdateNote(msg, { stale: true });
      return null;
    } finally {
      if (button) { button.disabled = false; button.textContent = label; }
    }
  }

  // --- Connect -------------------------------------------------------------
  $import?.addEventListener('click', () => {
    if (fsAccessSupported()) {
      runImport(async () => {
        const handle = await pickSalesDirectory();
        return importFromDirectory(handle);
      }, 'Reading the export folder…');
    } else {
      $folderInput?.click();
    }
  });
  $folderInput?.addEventListener('change', () => {
    if (!$folderInput.files?.length) return;
    runImport(() => importFromFileList($folderInput.files), 'Reading the selected files…');
    $folderInput.value = '';
  });

  // --- Search --------------------------------------------------------------
  $load?.addEventListener('click', async () => {
    if (!hasLimit()) {
      // The whole archive means a live-parcel fetch for every roll in it.
      // A date or price range set below trims that BEFORE the network (the sales
      // pre-join filters), so nudge once rather than silently grind.
      const go = window.confirm(
        'No sale date range or sale price is set, so the whole archive will load and '
        + 'every sale’s parcel will be fetched. Load it all?'
      );
      if (!go) return;
    }
    say('Merging the SABRE exports…');
    let payload;
    try {
      payload = await buildMergedCsv();
    } catch (err) {
      say(`SABRE merge failed: ${err?.message || err}`);
      return;
    }
    if (!payload) { say('Nothing imported yet — connect the export folder first.'); return; }
    setUpdateNote(
      payload.duplicatesDropped
        ? `Merged ${fmtN(payload.salesAvailable)} rows; ${fmtN(payload.duplicatesDropped)} duplicate row${payload.duplicatesDropped === 1 ? '' : 's'} from overlapping exports dropped.`
        : `Merged ${fmtN(payload.sales)} rows from the archive.`
    );
    await onLoad?.({ name: payload.name, text: payload.text });
  });

  // --- Reload --------------------------------------------------------------
  $refresh?.addEventListener('click', async () => {
    const handle = await getSavedDirectory().catch(() => null);
    if (!handle) {
      // Fallback-imported archive has no handle to re-read — re-pick.
      if (fsAccessSupported()) $import?.click();
      else $folderInput?.click();
      return;
    }
    const perm = await directoryPermission(handle, { request: true });
    if (perm !== 'granted') {
      const msg = 'Folder access not granted — Reload needs permission to re-read the exports.';
      say(msg);
      setUpdateNote(msg, { stale: true });
      return;
    }
    // force: a manual Reload should be certain, not clever — re-read
    // everything rather than trust mtimes (files are small).
    runImport(() => importFromDirectory(handle, { force: true }), 'Re-reading the export folder…',
      { button: $refresh });
  });

  // --- Disconnect ------------------------------------------------------------
  $forget?.addEventListener('click', async () => {
    const go = window.confirm(
      'Disconnect the SABRE sales database from this browser? The export '
      + 'folder on disk is untouched — reconnecting re-imports it.'
    );
    if (!go) return;
    await clearSales().catch(() => {});
    manualTouched = false;   // fresh start may steer again
    setUpdateNote('');
    await render();
    say('SABRE database disconnected.');
  });

  // --- Coverage ----------------------------------------------------------
  $coverage?.addEventListener('click', async () => {
    if (!$coverageModal) return;
    const [files, info] = await Promise.all([listFiles(), describeImport()]);
    if ($coverageSummary) {
      $coverageSummary.textContent = info.present
        ? `${fmtN(info.files)} file${info.files === 1 ? '' : 's'} · ${fmtN(info.rows)} rows · sales ${info.minSaleDate ? dateLabel(info.minSaleDate) : '—'} → ${info.maxSaleDate ? dateLabel(info.maxSaleDate) : '—'}`
        : 'Nothing imported yet.';
    }
    if ($coverageRows) {
      $coverageRows.textContent = '';
      for (const f of files) {
        const tr = document.createElement('tr');
        const cells = [
          f.name,
          fmtN(f.meta.rows),
          f.meta.minSaleDate || f.meta.maxSaleDate
            ? `${f.meta.minSaleDate ? dateLabel(f.meta.minSaleDate) : '—'} → ${f.meta.maxSaleDate ? dateLabel(f.meta.maxSaleDate) : '—'}`
            : '—',
          f.meta.source_mtime ? new Date(f.meta.source_mtime).toLocaleDateString('en-CA') : '—',
          f.meta.imported_at ? new Date(f.meta.imported_at).toLocaleDateString('en-CA') : '—',
        ];
        for (const c of cells) {
          const td = document.createElement('td');
          td.textContent = String(c);
          tr.appendChild(td);
        }
        $coverageRows.appendChild(tr);
      }
    }
    $coverageModal.showModal();
  });
  $coverageClose?.addEventListener('click', () => $coverageModal?.close());

  // --- The date-range hint tracks the date pickers and the price boxes -----
  for (const id of ['sales-date-from', 'sales-date-to', 'sales-price-low', 'sales-price-high']) {
    for (const evt of ['input', 'change']) {
      document.getElementById(id)?.addEventListener(evt, () => {
        if ($daterangeHint && !$ready?.hidden) $daterangeHint.hidden = hasLimit();
      });
    }
  }

  // --- Init: render, then quietly check the folder for newer files ---------
  (async () => {
    const info = await render();
    if (!info.present) return;
    const handle = await getSavedDirectory().catch(() => null);
    if (!handle) return;
    // No permission REQUEST here — that needs a user gesture. 'granted'
    // survives within a session; 'prompt' just means the check stays quiet.
    const updates = await checkForUpdates(handle);
    if (updates?.count) {
      setUpdateNote(
        `${fmtN(updates.count)} file${updates.count === 1 ? '' : 's'} changed on disk — hit 🔄 Reload to pick up the new data.`,
        { stale: true },
      );
    }
  })();

  return { refresh: render };
}
