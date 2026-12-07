// Addenda / Parcel Pack image format (2026-12-07). The packs are built as
// PNG; at download time the review window can save them as JPG instead, each
// under PACK_JPEG_MAX_BYTES (1950 x 1050 aerial PNGs ran 3-5 MB).
//
// The renaming half is pure and tested (test/packImageFormat.test.js); the
// encoder needs a browser canvas.

export const PACK_JPEG_MAX_BYTES = 1000 * 1000;
// Tried in order until the image fits. Map frames land at 0.9; only busy
// aerials or a large 45-degree screen grab go lower.
export const PACK_JPEG_QUALITIES = [0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5];

/** `name` with a trailing .png swapped for .jpg (case kept loose). */
export function jpgName(name) {
  return String(name).replace(/\.png$/i, '.jpg');
}

/** README text with every "something.png" (and "-*.png" pattern) named .jpg. */
export function jpgReadme(text) {
  return String(text).replace(/\.png\b/gi, '.jpg');
}

/**
 * Re-encode PNG bytes as JPEG under `maxBytes`: the quality steps down, and
 * if even the lowest step is too big the image is scaled by 0.85 and tried
 * again. White under any transparency (JPEG has no alpha).
 * @returns {Promise<Uint8Array>}
 */
export async function pngBytesToJpeg(bytes, maxBytes = PACK_JPEG_MAX_BYTES) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  try {
    let scale = 1;
    for (let round = 0; round < 6; round++) {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * scale));
      c.height = Math.max(1, Math.round(bmp.height * scale));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      let blob = null;
      for (const q of PACK_JPEG_QUALITIES) {
        blob = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', q));
        if (!blob) throw new Error('JPEG encode failed');
        if (blob.size <= maxBytes) return new Uint8Array(await blob.arrayBuffer());
      }
      scale *= 0.85;
    }
    throw new Error('could not fit the image under the size limit');
  } finally {
    bmp.close?.();
  }
}

/**
 * The pack's files in `format` ('png' leaves them as built; 'jpg' converts
 * each .png and rewrites README.txt's file names to match).
 */
export async function packFilesAs(files, format, encode = pngBytesToJpeg) {
  if (format !== 'jpg') return files;
  const out = [];
  for (const f of files) {
    if (/\.png$/i.test(f.name)) {
      out.push({ ...f, name: jpgName(f.name), data: await encode(f.data) });
    } else if (/^readme\.txt$/i.test(f.name)) {
      const text = new TextDecoder().decode(f.data);
      out.push({ ...f, data: new TextEncoder().encode(jpgReadme(text)) });
    } else {
      out.push(f);
    }
  }
  return out;
}
