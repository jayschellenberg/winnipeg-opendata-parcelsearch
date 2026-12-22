"""Merge block MBTiles (written in parallel by build_ortho_tiles.ps1) into one.

usage: python -I mbtiles_merge.py OUT.mbtiles "W,S,E,N" NAME PART.mbtiles...

Parts come from aligned, non-overlapping windows of one raster, so their tiles
never collide. The metadata is the first part's with bounds and name set for
the whole raster, which is what gdaladdo and pmtiles convert read.
"""
import os
import sqlite3
import sys

out, bounds, name, parts = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]
if os.path.exists(out):
    os.remove(out)
db = sqlite3.connect(out)
db.executescript(
    "PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;"
    "CREATE TABLE tiles (zoom_level INTEGER NOT NULL, tile_column INTEGER NOT NULL,"
    " tile_row INTEGER NOT NULL, tile_data BLOB NOT NULL,"
    " UNIQUE (zoom_level, tile_column, tile_row));"
    "CREATE TABLE metadata (name TEXT, value TEXT);"
)
meta_done = False
total = 0
for p in parts:
    db.execute("ATTACH DATABASE ? AS p", (p,))
    if not meta_done:
        db.execute("INSERT INTO metadata SELECT name, value FROM p.metadata")
        meta_done = True
    n = db.execute("INSERT INTO tiles SELECT * FROM p.tiles").rowcount
    total += n
    db.commit()
    db.execute("DETACH DATABASE p")
for k, v in (("bounds", bounds), ("name", name), ("description", name)):
    db.execute("DELETE FROM metadata WHERE name = ?", (k,))
    db.execute("INSERT INTO metadata VALUES (?, ?)", (k, v))
db.commit()
db.close()
print(f"merged {len(parts)} parts, {total} tiles -> {out}")
