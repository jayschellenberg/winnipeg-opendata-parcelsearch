/*
 * Kept parcels — a cart for building one parcel set out of several
 * separate searches (Jason, 2026-12-08: "216 Logan Ave" and "618 Main
 * Street" are each easiest found by civic address, but mapping them
 * together needs one roll list).
 *
 * Search an address, Keep it, search the next, Keep that; the kept
 * parcels stay drawn on the map in their own colour meanwhile, and Show
 * all runs one roll search for the lot (the same path Import list
 * uses), so the grid, totals, export and Addenda Pack see a normal
 * multi-roll result.
 *
 * THIS VISIT ONLY, by choice: held in memory, never in localStorage or a
 * job file. A reload empties it (main.js asks before a reload that would).
 *
 *
 * SUBJECT (Jason, 2026-12-14): one kept parcel can be tagged the subject
 * property. ordered() then lists the subject first and the rest nearest
 * to farthest, each with its straight-line distance from the subject,
 * centre to centre: the City's own centroid when the record has
 * one (what the Sales Analysis Dist (km) column uses), else the middle of
 * the outline's bounding box.
 * main.js keeps the tag in step with the Sales Analysis subject.
 *
 * Pure: no DOM, no map, no fetch, so it is unit tested in
 * test/keptParcels.test.js. Geometry is optional on an item (a map-popup
 * Keep supplies the roll first and the outline once it is fetched);
 * toFeatureCollection() skips items that have none yet.
 */

import { normalizeRoll } from './sales.js';

/**
 * @typedef {Object} KeptParcel
 * @property {string} roll     11-digit normalized roll
 * @property {string} address  civic address as the record spells it ('' if none)
 * @property {Object|null} geometry GeoJSON geometry, or null until known
 * @property {number[]|null} centroid [lon, lat] from the record, or null
 */

/**
 * A parcel's middle as [lon, lat]: the midpoint of its outline's bounding
 * box. Null without an outline.
 */
export function keptBboxMid(geometry) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const walk = (c) => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number') {
      if (c[0] < minX) minX = c[0];
      if (c[0] > maxX) maxX = c[0];
      if (c[1] < minY) minY = c[1];
      if (c[1] > maxY) maxY = c[1];
      return;
    }
    for (const x of c) walk(x);
  };
  walk(geometry?.coordinates);
  return Number.isFinite(minX) && Number.isFinite(minY) ? [(minX + maxX) / 2, (minY + maxY) / 2] : null;
}

/** Straight-line (great-circle) kilometres between two [lon, lat] points. */
export function keptDistKm(a, b) {
  if (!a || !b) return null;
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const okPoint = (c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]);
/** Where a kept parcel is measured from. */
const pointOf = (p) => (okPoint(p.centroid) ? p.centroid : keptBboxMid(p.geometry));

export function createKeptParcels() {
  /** @type {Map<string, KeptParcel>} insertion order = the order kept */
  const items = new Map();
  let subjectKey = '';
  const listeners = new Set();
  const emit = () => { for (const fn of listeners) fn(); };

  return {
    /**
     * Add parcels. Already-kept rolls are not duplicated, but a missing
     * geometry or address on the kept copy is filled from the new one.
     * @param {Array<{roll: string|number, address?: string, geometry?: Object}>} list
     * @returns {number} how many rolls were NEW
     */
    add(list) {
      let added = 0;
      let changed = false;
      for (const it of list || []) {
        const roll = normalizeRoll(it?.roll);
        if (!roll) continue;
        const prev = items.get(roll);
        if (prev) {
          if (!prev.geometry && it.geometry) { prev.geometry = it.geometry; changed = true; }
          if (!prev.address && it.address) { prev.address = String(it.address); changed = true; }
          if (!prev.centroid && okPoint(it.centroid)) { prev.centroid = it.centroid; changed = true; }
          continue;
        }
        items.set(roll, {
          roll,
          address: it.address ? String(it.address) : '',
          geometry: it.geometry || null,
          centroid: okPoint(it.centroid) ? it.centroid : null,
        });
        added += 1;
      }
      if (added || changed) emit();
      return added;
    },
    /** Remove one roll. @returns {boolean} whether it was kept */
    remove(roll) {
      const key = normalizeRoll(roll);
      const ok = items.delete(key);
      if (ok && key === subjectKey) subjectKey = '';
      if (ok) emit();
      return ok;
    },
    clear() {
      if (!items.size) return;
      items.clear();
      subjectKey = '';
      emit();
    },
    has(roll) { return items.has(normalizeRoll(roll)); },
    /**
     * Tag one kept parcel as the subject; a falsy roll (or one that is not
     * kept) clears the tag. @returns {boolean} whether anything changed
     */
    setSubject(roll) {
      const key = roll ? normalizeRoll(roll) : '';
      const next = key && items.has(key) ? key : '';
      if (next === subjectKey) return false;
      subjectKey = next;
      emit();
      return true;
    },
    /** @returns {KeptParcel|null} the subject, if one is tagged */
    subject() { return items.get(subjectKey) || null; },
    isSubject(roll) { return !!subjectKey && normalizeRoll(roll) === subjectKey; },
    /** Where distances are measured from: the subject's [lon, lat], or null. */
    subjectPoint() {
      const subj = items.get(subjectKey);
      return subj ? pointOf(subj) : null;
    },
    /**
     * The list as the tray shows it. No subject: the order kept, no
     * distances. With one: the subject first, then nearest to farthest;
     * a parcel whose position is not known yet goes last.
     * @returns {Array<{item: KeptParcel, isSubject: boolean, distKm: number|null}>}
     */
    ordered() {
      const subj = items.get(subjectKey);
      const all = [...items.values()];
      if (!subj) return all.map((item) => ({ item, isSubject: false, distKm: null }));
      const from = pointOf(subj);
      const rest = all.filter((p) => p !== subj)
        .map((item) => ({ item, isSubject: false, distKm: keptDistKm(from, pointOf(item)) }));
      rest.sort((a, b) => (a.distKm ?? Infinity) - (b.distKm ?? Infinity));
      return [{ item: subj, isSubject: true, distKm: null }, ...rest];
    },
    get size() { return items.size; },
    /** @returns {KeptParcel[]} in the order kept */
    list() { return [...items.values()]; },
    /** @returns {string[]} rolls in the order kept */
    rolls() { return [...items.keys()]; },
    /** Rolls still waiting for an outline. */
    missingGeometry() { return this.list().filter((p) => !p.geometry).map((p) => p.roll); },
    /** The kept outlines for the map layer. */
    toFeatureCollection() {
      return {
        type: 'FeatureCollection',
        features: this.list()
          .filter((p) => p.geometry)
          .map((p) => ({
            type: 'Feature',
            properties: { roll_number: p.roll, full_address: p.address },
            geometry: p.geometry,
          })),
      };
    },
    /** @param {() => void} fn called after every change. @returns unsubscribe */
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** The app's one cart: main.js (tray, results-bar Keep, map layer) and
 *  map.js (popup Keep) share it. */
export const keptParcels = createKeptParcels();
