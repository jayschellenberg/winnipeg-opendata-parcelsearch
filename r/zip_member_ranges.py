"""List the members of a REMOTE zip with the byte range each one's data
occupies, reading only the zip's directories over HTTP Range requests.

    python -I zip_member_ranges.py <url>   ->  JSON list on stdout:
    [{"name": ..., "offset": <first data byte>, "size": <bytes>, "stored": true}, ...]

build_ortho_tiles.ps1 uses this to pull one member of a 96 GB zip with
several parallel curl range downloads (one HTTP connection from the City's
blob store tops out near 2.5 MB/s; GDAL's /vsizip//vsicurl/ copy managed
about 0.3 MB/s). "stored" members can be cut straight out of the zip;
deflated ones are cut the same way and then inflated locally:

    python -I zip_member_ranges.py inflate <cut.bin> <out> <file_size> <crc>
"""
import json
import struct
import sys
import urllib.request
import zipfile
import zlib


class HttpFile:
    """Read-only, seekable file over HTTP Range requests, with a small cache."""

    def __init__(self, url):
        self.url = url
        self.pos = 0
        req = urllib.request.Request(url, method="HEAD")
        with urllib.request.urlopen(req, timeout=60) as r:
            self.size = int(r.headers["Content-Length"])
        self.cache_start, self.cache = -1, b""

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos

    def _fetch(self, start, n):
        end = min(self.size, start + n) - 1
        req = urllib.request.Request(self.url, headers={"Range": f"bytes={start}-{end}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.read()

    def read(self, n=-1):
        if n < 0:
            n = self.size - self.pos
        n = min(n, self.size - self.pos)
        if n <= 0:
            return b""
        cs = self.cache_start
        if not (cs >= 0 and cs <= self.pos and self.pos + n <= cs + len(self.cache)):
            self.cache_start = self.pos
            self.cache = self._fetch(self.pos, max(n, 1 << 20))
        i = self.pos - self.cache_start
        out = self.cache[i:i + n]
        self.pos += len(out)
        return out


def main(url):
    f = HttpFile(url)
    z = zipfile.ZipFile(f)
    out = []
    for info in z.infolist():
        if info.is_dir():
            continue
        f.seek(info.header_offset)
        hdr = f.read(30)
        sig, *_rest = struct.unpack("<IHHHHHIIIHH", hdr)
        if sig != 0x04034B50:
            raise SystemExit(f"bad local header for {info.filename}")
        name_len, extra_len = struct.unpack("<HH", hdr[26:30])
        out.append({
            "name": info.filename,
            "offset": info.header_offset + 30 + name_len + extra_len,
            "size": info.compress_size,
            "stored": info.compress_type == zipfile.ZIP_STORED,
            "deflated": info.compress_type == zipfile.ZIP_DEFLATED,
            "file_size": info.file_size,
            "crc": info.CRC,
        })
    json.dump(out, sys.stdout)


def inflate(src, dst, file_size, crc):
    """Raw-inflate one deflated member's bytes (cut from the zip) to dst,
    checking its size and CRC-32 against the zip directory."""
    d = zlib.decompressobj(-15)
    got, c = 0, 0
    with open(src, "rb") as fi, open(dst, "wb") as fo:
        while True:
            buf = fi.read(16 << 20)
            if not buf:
                break
            out = d.decompress(buf)
            fo.write(out); got += len(out); c = zlib.crc32(out, c)
        out = d.flush()
        fo.write(out); got += len(out); c = zlib.crc32(out, c)
    if got != file_size or c != crc:
        raise SystemExit(f"inflate check failed: {got} bytes crc {c:08x}, want {file_size} crc {crc:08x}")


if __name__ == "__main__":
    if sys.argv[1] == "inflate":
        inflate(sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]))
    else:
        main(sys.argv[1])
