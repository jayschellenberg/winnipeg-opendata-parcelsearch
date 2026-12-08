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
 */

export function createKeptParcels() {
  /** @type {Map<string, KeptParcel>} insertion order = the order kept */
  const items = new Map();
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
          continue;
        }
        items.set(roll, {
          roll,
          address: it.address ? String(it.address) : '',
          geometry: it.geometry || null,
        });
        added += 1;
      }
      if (added || changed) emit();
      return added;
    },
    /** Remove one roll. @returns {boolean} whether it was kept */
    remove(roll) {
      const ok = items.delete(normalizeRoll(roll));
      if (ok) emit();
      return ok;
    },
    clear() {
      if (!items.size) return;
      items.clear();
      emit();
    },
    has(roll) { return items.has(normalizeRoll(roll)); },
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
