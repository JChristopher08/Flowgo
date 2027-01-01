import { buildLaneStandaloneSvg, buildStandaloneSvg } from './renderer.js';
import { createZipBytes } from './zip.js';

function slugifyFilename(name, fallback = 'flow') {
  const slug = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}

function dataUrlToUint8Array(dataUrl) {
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function rasterizeSvgToPng(svg, width, height, scale) {
  const pixelWidth = Math.round(width * scale);
  const pixelHeight = Math.round(height * scale);

  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) =>
        reject(new Error(`Failed to rasterize SVG: ${err?.message || 'unknown error'}`));
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;

    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/png');
    return {
      dataUrl,
      width: pixelWidth,
      height: pixelHeight,
      logicalWidth: width,
      logicalHeight: height,
      scale,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Renders the full Flowgo diagram (main flow + all side-by-side subroutines)
 * at crisp 2x or 3x retina resolution onto an offscreen canvas and returns a PNG data URL.
 */
export async function exportLayoutToPng(layout, { scale = 2, transparent = false, margin = 56 } = {}) {
  const { svg, width, height } = buildStandaloneSvg(layout, { transparent, margin });
  return rasterizeSvgToPng(svg, width, height, scale);
}

/**
 * Renders the main branch and each subroutine as individual high-res PNGs,
 * packaged cleanly into a single .zip archive.
 */
export async function exportLanesToZip(layout, { scale = 2, transparent = false, margin = 56 } = {}) {
  const entries = [];
  const usedNames = new Set();

  for (let i = 0; i < layout.lanes.length; i++) {
    const lane = layout.lanes[i];
    const { svg, width, height } = buildLaneStandaloneSvg(layout, lane.id, { transparent, margin });
    const rendered = await rasterizeSvgToPng(svg, width, height, scale);

    const prefix = String(i).padStart(2, '0');
    const baseSlug = lane.isSubroutine
      ? slugifyFilename(lane.title, `subroutine-${i}`)
      : 'main-flow';

    let fileName = `${prefix}-${baseSlug}.png`;
    let dup = 2;
    while (usedNames.has(fileName)) {
      fileName = `${prefix}-${baseSlug}-${dup++}.png`;
    }
    usedNames.add(fileName);

    entries.push({
      name: fileName,
      data: dataUrlToUint8Array(rendered.dataUrl),
    });
  }

  const zipBytes = createZipBytes(entries);
  return {
    zipBytes,
    fileCount: entries.length,
    fileNames: entries.map((e) => e.name),
    scale,
  };
}
