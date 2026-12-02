/*
 * The job file (ported from the Manitoba app, 2026-12-02): one JSON file that
 * carries a Sales Analysis assignment between browsers and machines and back
 * to a report's exact charts.
 *
 * It holds the search criteria (the saved-search YAML, lib/searchCriteria.js,
 * unchanged, so the two formats can never drift), the grid's sort and
 * unticked rows, the comp tags and Land Sets, the exclusion reasons and the
 * Sales Charts page's settings.
 *
 * WINNIPEG DIFFERENCE: the job never holds the sales. Manitoba's embeds the
 * loaded CSV so a job reopens anywhere; the Winnipeg sales are SABRE / MAO
 * subscriber exports, so this file carries only a FINGERPRINT of the file
 * the job was made from (its name, its data-row count and a hash of its
 * text) and the KEYS that point into it. Reopening a job puts every setting
 * back at once; the unticked rows come back when that sales file is loaded
 * again, and the fingerprint says whether it is the same file.
 *
 * The keys still name sales (roll, instrument number, sale date, and the
 * address a comp tag remembers), so keep the file as privately as the work
 * file and the CSV export. main.js gathers and applies it; this module only
 * builds, names and validates the document, so it runs under node.
 */

export const JOB_APP = 'winnipeg-parcelsearch-job';
export const JOB_VERSION = 1;

/** Field names a job must never carry: the sales themselves. (`rows` is
 *  the data-row COUNT; an array there would be the rows.) */
const SALES_PAYLOAD_KEYS = ['text', 'csv', 'data'];
const holdsSales = (s) => SALES_PAYLOAD_KEYS.some((k) => k in s) || Array.isArray(s.rows);

/**
 * A short fingerprint of a sales file's text: FNV-1a 32-bit over the text,
 * plus its length. Enough to tell "the same file" from "a different one"
 * without holding any of it.
 */
export function salesFingerprint(text) {
  const t = String(text ?? '');
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16).padStart(8, '0')}-${t.length}`;
}

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = (v) => (Array.isArray(v) ? v : []);
const strs = (v) => arr(v).filter((k) => typeof k === 'string');

/** The sales reference: name, row count and fingerprint only. */
function salesRef(s) {
  if (!s || typeof s !== 'object') return null;
  return {
    name: String(s.name || ''),
    rows: Number.isInteger(s.rows) && s.rows >= 0 ? s.rows : null,
    fingerprint: typeof s.fingerprint === 'string' ? s.fingerprint : '',
  };
}

/** Assemble the document. Every part is optional. */
export function buildJob({
  savedAt = new Date().toISOString(), build = '', name = '', criteria = '', sales = null,
  grid = {}, tags = null, reasons = {}, charts = {},
} = {}) {
  if (sales && holdsSales(sales)) {
    throw new Error('A Winnipeg job file never holds the sales themselves.');
  }
  return {
    app: JOB_APP,
    version: JOB_VERSION,
    savedAt,
    build,
    name,
    criteria: String(criteria || ''),
    sales: salesRef(sales),
    grid: {
      sort: grid.sort && typeof grid.sort.col === 'string' ? { col: grid.sort.col, dir: grid.sort.dir === 'desc' ? 'desc' : 'asc' } : null,
      unticked: strs(grid.unticked),
    },
    tags,
    reasons: obj(reasons),
    charts: { opts: charts.opts && typeof charts.opts === 'object' ? charts.opts : null, workfileOff: strs(charts.workfileOff) },
  };
}

/**
 * Read a job file's text into a document, or throw an Error whose message
 * can be shown as it is. Unknown later versions are refused rather than
 * half-applied; a Manitoba job (which embeds its sales) is refused by name.
 */
export function parseJob(text) {
  let doc;
  try { doc = JSON.parse(String(text ?? '')); } catch { throw new Error('This is not a job file (it is not valid JSON).'); }
  if (doc?.app === 'manitoba-parcelsearch-job') {
    throw new Error('This is a Manitoba Parcel Search job file. Open it in the Manitoba app.');
  }
  if (!doc || typeof doc !== 'object' || doc.app !== JOB_APP) {
    throw new Error('This is not a Winnipeg Parcel Search job file.');
  }
  if (!Number.isInteger(doc.version) || doc.version < 1) throw new Error('This job file has no valid version.');
  if (doc.version > JOB_VERSION) {
    throw new Error(`This job file was saved by a newer version of the site (job version ${doc.version}). Reload the page and try again.`);
  }
  return {
    app: doc.app,
    version: doc.version,
    savedAt: typeof doc.savedAt === 'string' ? doc.savedAt : '',
    build: typeof doc.build === 'string' ? doc.build : '',
    name: typeof doc.name === 'string' ? doc.name : '',
    criteria: typeof doc.criteria === 'string' ? doc.criteria : '',
    // Anything else under `sales` (a hand-edited file) is dropped here.
    sales: salesRef(doc.sales),
    grid: {
      sort: doc.grid?.sort && typeof doc.grid.sort.col === 'string'
        ? { col: doc.grid.sort.col, dir: doc.grid.sort.dir === 'desc' ? 'desc' : 'asc' } : null,
      unticked: strs(doc.grid?.unticked),
    },
    tags: doc.tags && typeof doc.tags === 'object' ? doc.tags : null,
    reasons: obj(doc.reasons),
    charts: { opts: doc.charts?.opts && typeof doc.charts.opts === 'object' ? doc.charts.opts : null, workfileOff: strs(doc.charts?.workfileOff) },
  };
}

/** "wps-job-12345678900-2026-12-02.json" — the subject roll when there is one. */
export function jobFileName(subjectRoll, dateText) {
  const who = String(subjectRoll || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'sales';
  return `wps-job-${who}-${dateText}.json`;
}

/**
 * How the sales now loaded compare with the job's: 'same' (fingerprint
 * matches), 'different' (another file, or the same file edited), 'none'
 * (nothing loaded yet) or 'unknown' (the job has no fingerprint).
 */
export function salesMatch(jobSales, loaded) {
  if (!jobSales?.fingerprint) return 'unknown';
  if (!loaded?.fingerprint) return 'none';
  return jobSales.fingerprint === loaded.fingerprint ? 'same' : 'different';
}
