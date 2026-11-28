// Melody in Frame — frame the SYMPHONY "Your Melody" card into a 1024x1024 entry image.
// Reads capture.png (the faithful render of the site's Your Melody card), crops tight to
// the card, scales it large, and composes it with a title and a neat gold frame.
// Node 22, standard library only. No network, no randomness, no clock: two runs
// over the same input produce byte-identical output.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync, deflateSync } from "node:zlib";

// ---- Melody facts (verified on chain, 28 Nov 2026) ----
const MELODY_NUMBER = 634;
const NOTES = ["E5", "C4", "A5", "D5", "A5", "C4", "A5", "G4"];
const BEATS = [0.5, 1, 1, 0.5, 0.5, 1, 1, 0.5];

// ---- Palette (sampled from the card render) ----
const NAVY_BG = [11, 18, 41];
const NAVY_CARD = [18, 28, 63];
const GOLD_TEXT = [232, 201, 106];
const GOLD_PILL = [209, 168, 57];
const NAVY_INK = [18, 28, 63];

// ---- Output canvas ----
const OUT_W = 1024;
const OUT_H = 1024;
const MAX_BYTES = 1048576;

// ---- Tiny image type (RGB, 8 bit) ----
type Img = { w: number; h: number; data: Buffer };

function makeImg(w: number, h: number, fill: number[]): Img {
  const data = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    data[i * 3] = fill[0];
    data[i * 3 + 1] = fill[1];
    data[i * 3 + 2] = fill[2];
  }
  return { w, h, data };
}

function setPx(img: Img, x: number, y: number, c: number[]): void {
  if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
  const o = (y * img.w + x) * 3;
  img.data[o] = c[0];
  img.data[o + 1] = c[1];
  img.data[o + 2] = c[2];
}

function getPx(img: Img, x: number, y: number): number[] {
  const o = (y * img.w + x) * 3;
  return [img.data[o], img.data[o + 1], img.data[o + 2]];
}

function fillRect(img: Img, x: number, y: number, w: number, h: number, c: number[]): void {
  for (let yy = Math.max(0, y); yy < Math.min(img.h, y + h); yy++) {
    for (let xx = Math.max(0, x); xx < Math.min(img.w, x + w); xx++) {
      setPx(img, xx, yy, c);
    }
  }
}

function drawFrame(img: Img, inset: number, thick: number, c: number[]): void {
  fillRect(img, inset, inset, img.w - inset * 2, thick, c);
  fillRect(img, inset, img.h - inset - thick, img.w - inset * 2, thick, c);
  fillRect(img, inset, inset, thick, img.h - inset * 2, c);
  fillRect(img, img.w - inset - thick, inset, thick, img.h - inset * 2, c);
}

// Filled rectangle with rounded corners (pill / banner background).
function drawRoundedRect(img: Img, x: number, y: number, w: number, h: number, radius: number, c: number[]): void {
  const r = Math.min(radius, Math.floor(w / 2), Math.floor(h / 2));
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      const cx = Math.max(x + r, Math.min(x + w - 1 - r, xx));
      const cy = Math.max(y + r, Math.min(y + h - 1 - r, yy));
      const dx = xx - cx, dy = yy - cy;
      if (dx * dx + dy * dy <= r * r) setPx(img, xx, yy, c);
    }
  }
}

// ---- Note centres: scan the note band for bright-gold text, cluster into notes ----
function isBrightGold(r: number, g: number, b: number): boolean {
  return r > 170 && g > 140 && b < 150 && r - b > 60;
}

function detectNoteCenters(card: Img): number[] {
  const bandTop = Math.floor(card.h * 0.4);
  const bandBot = Math.floor(card.h * 0.6);
  const colCount = new Array(card.w).fill(0);
  for (let y = bandTop; y < bandBot; y++) {
    for (let x = 0; x < card.w; x++) {
      const [r, g, b] = getPx(card, x, y);
      if (isBrightGold(r, g, b)) colCount[x]++;
    }
  }
  const runs: [number, number][] = [];
  let start = -1;
  for (let x = 0; x < card.w; x++) {
    if (colCount[x] > 0 && start < 0) start = x;
    if ((colCount[x] === 0 || x === card.w - 1) && start >= 0) {
      runs.push([start, x === card.w - 1 && colCount[x] > 0 ? x : x - 1]);
      start = -1;
    }
  }
  const merged: [number, number][] = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && run[0] - last[1] <= 18) last[1] = run[1];
    else merged.push([run[0], run[1]]);
  }
  // Drop the card's own gold border verticals at the left/right edges.
  const inner = merged.filter(([a, b]) => {
    const cx = (a + b) / 2;
    return cx > 15 && cx < card.w - 15;
  });
  const centers: number[] = [];
  for (const [a, b] of inner) {
    let sx = 0, n = 0;
    for (let x = a; x <= b; x++) {
      sx += colCount[x] * x;
      n += colCount[x];
    }
    if (n > 0) centers.push(sx / n);
  }
  if (centers.length === 8) return centers;
  // Fallback: eight equal divisions of the detected text span.
  if (inner.length > 0) {
    const lo = inner[0][0];
    const hi = inner[inner.length - 1][1];
    const step = (hi - lo) / 8;
    const out: number[] = [];
    for (let i = 0; i < 8; i++) out.push(lo + step * (i + 0.5));
    return out;
  }
  const step = card.w / 8;
  const out: number[] = [];
  for (let i = 0; i < 8; i++) out.push(step * (i + 0.5));
  return out;
}

function drawRhythmMarks(canvas: Img, card: Img, cardX: number, cardY: number, cardOutW: number, cardOutH: number): void {
  const centers = detectNoteCenters(card);
  const markY = Math.round(cardY + 0.65 * cardOutH);
  const scale = 4;
  for (let i = 0; i < 8; i++) {
    const srcX = centers[i];
    const outX = Math.round(cardX + srcX * (cardOutW / card.w));
    if (BEATS[i] === 0.5) {
      drawGlyph(canvas, HALF_GLYPH, outX - 3 * scale, markY - 4 * scale, scale, GOLD_TEXT);
    } else {
      drawGlyph(canvas, FONT["1"], outX - Math.floor(2.5 * scale), markY - Math.floor(3.5 * scale), scale, GOLD_TEXT);
    }
  }
}

// ---- CRC32 (PNG chunks) ----
const CRC_TABLE: number[] = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

// ---- PNG decode (8-bit, colour types 2 RGB and 6 RGBA, no interlace) ----
function decodePng(buf: Buffer): Img {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG file");
  let pos = 8;
  let w = 0, h = 0, bitDepth = 0, colourType = 0;
  const idatParts: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      bitDepth = data[8];
      colourType = data[9];
      if (data[12] !== 0) throw new Error("interlaced PNG not supported");
    } else if (type === "IDAT") {
      idatParts.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + len;
  }
  const channels = colourType === 6 ? 4 : colourType === 2 ? 3 : 0;
  if (!channels || bitDepth !== 8) throw new Error("unsupported PNG colour type or depth");
  const raw = inflateSync(Buffer.concat(idatParts));
  const stride = w * channels;
  const img = makeImg(w, h, [0, 0, 0]);
  let src = 0;
  for (let y = 0; y < h; y++) {
    const filter = raw[src++];
    const rowStart = y * w * 3;
    const rowBuf = Buffer.alloc(stride);
    const prevRow = y > 0 ? img.data.subarray((y - 1) * w * 3, y * w * 3) : null;
    for (let x = 0; x < stride; x++) {
      const v = raw[src++];
      const left = x >= channels ? rowBuf[x - channels] : 0;
      const up = prevRow ? prevRow[(x / channels | 0) * 3 + (x % channels)] : 0;
      const upLeft = prevRow && x >= channels ? prevRow[((x - channels) / channels | 0) * 3 + ((x - channels) % channels)] : 0;
      let val = v;
      if (filter === 1) val = (v + left) & 255;
      else if (filter === 2) val = (v + up) & 255;
      else if (filter === 3) val = (v + ((left + up) >> 1)) & 255;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
        val = (v + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 255;
      }
      rowBuf[x] = val;
    }
    for (let x = 0; x < w; x++) {
      const o = rowStart + x * 3;
      img.data[o] = rowBuf[x * channels];
      img.data[o + 1] = rowBuf[x * channels + 1];
      img.data[o + 2] = rowBuf[x * channels + 2];
    }
  }
  return img;
}

// ---- PNG encode (per-row best filter by smallest absolute sum, deflate level 9) ----
function paethPredict(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function encodePng(img: Img): Buffer {
  const { w, h } = img;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const row = img.data.subarray(y * w * 3, (y + 1) * w * 3);
    const prev = y > 0 ? img.data.subarray((y - 1) * w * 3, y * w * 3) : null;
    let bestFilter = 0;
    let bestScore = Infinity;
    let bestRow: Buffer | null = null;
    for (let f = 0; f < 5; f++) {
      const out = Buffer.alloc(w * 3);
      let score = 0;
      for (let x = 0; x < w * 3; x++) {
        const left = x >= 3 ? row[x - 3] : 0;
        const up = prev ? prev[x] : 0;
        const upLeft = prev && x >= 3 ? prev[x - 3] : 0;
        let pred = 0;
        if (f === 1) pred = left;
        else if (f === 2) pred = up;
        else if (f === 3) pred = (left + up) >> 1;
        else if (f === 4) pred = paethPredict(left, up, upLeft);
        const d = (row[x] - pred) & 255;
        out[x] = d;
        score += d < 128 ? d : 256 - d;
      }
      if (score < bestScore) {
        bestScore = score;
        bestFilter = f;
        bestRow = out;
      }
    }
    raw[y * (1 + w * 3)] = bestFilter;
    (bestRow as Buffer).copy(raw, y * (1 + w * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  const idat = deflateSync(raw, { level: 9 });
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

// ---- 5x7 bitmap font ("#" ink, "." empty) ----
const FONT: Record<string, string[]> = {
  "A": [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  "B": ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  "C": [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  "D": ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  "E": ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  "F": ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  "H": ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  "I": ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "#####"],
  "L": ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  "M": ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  "N": ["#...#", "##..#", "##..#", "#.#.#", "#..##", "#..##", "#...#"],
  "O": [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  "P": ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  "R": ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  "S": [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  "T": ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  "U": ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  "Y": ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  "0": [".###.", "#..##", "#.#.#", "#.#.#", "##..#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  "3": ["####.", "....#", "....#", ".###.", "....#", "....#", "####."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "6": [".###.", "#....", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "...#.", "..#..", "..#..", "..#.."],
  ".": [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
  ":": [".....", ".##..", ".##..", ".....", ".##..", ".##..", "....."],
  "=": [".....", ".....", "#####", ".....", "#####", ".....", "....."],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  "/": ["....#", "...#.", "...#.", "..#..", ".#...", ".#...", "#...."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};
// Half-beat mark, 6 wide x 8 tall: small "1" top-left, slash, small "2" bottom-right.
const HALF_GLYPH: string[] = [
  ".#....",
  "##...#",
  ".#..#.",
  ".#.#..",
  ".##...",
  "....##",
  ".....#",
  "...###",
];

function drawGlyph(img: Img, glyph: string[], x: number, y: number, scale: number, c: number[]): void {
  const gh = glyph.length;
  const gw = glyph[0].length;
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      if (glyph[gy][gx] === "#") {
        fillRect(img, x + gx * scale, y + gy * scale, scale, scale, c);
      }
    }
  }
}

function textWidth(text: string, scale: number): number {
  let w = 0;
  for (const ch of text) {
    const g = FONT[ch];
    w += (g ? g[0].length : 5) * scale + scale;
  }
  return w - scale;
}

function drawText(img: Img, text: string, x: number, y: number, scale: number, c: number[]): void {
  let cx = x;
  for (const ch of text) {
    const g = FONT[ch];
    if (g) drawGlyph(img, g, cx, y, scale, c);
    cx += 6 * scale;
  }
}

function drawCenteredText(img: Img, text: string, cx: number, y: number, scale: number, c: number[]): void {
  drawText(img, text, Math.round(cx - textWidth(text, scale) / 2), y, scale, c);
}

// ---- Card detection: gold border bounding box ----
function isGoldBorder(r: number, g: number, b: number): boolean {
  return r > 150 && g > 100 && b < 120 && r - b > 70;
}

function findCard(src: Img): { x: number; y: number; w: number; h: number } {
  let minX = src.w, maxX = -1, minY = src.h, maxY = -1;
  for (let y = 0; y < src.h; y++) {
    for (let x = 0; x < src.w; x++) {
      const [r, g, b] = getPx(src, x, y);
      if (isGoldBorder(r, g, b)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) throw new Error("card border not found in capture");
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function crop(img: Img, box: { x: number; y: number; w: number; h: number }): Img {
  const out = makeImg(box.w, box.h, [0, 0, 0]);
  for (let y = 0; y < box.h; y++) {
    for (let x = 0; x < box.w; x++) {
      const [r, g, b] = getPx(img, box.x + x, box.y + y);
      setPx(out, x, y, [r, g, b]);
    }
  }
  return out;
}

// Bilinear resample, deterministic, edges clamped.
function scaleBilinear(src: Img, dw: number, dh: number): Img {
  const out = makeImg(dw, dh, [0, 0, 0]);
  for (let y = 0; y < dh; y++) {
    const sy = (y + 0.5) * (src.h / dh) - 0.5;
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(src.h - 1, y0 + 1);
    const fy = Math.max(0, Math.min(1, sy - y0));
    for (let x = 0; x < dw; x++) {
      const sx = (x + 0.5) * (src.w / dw) - 0.5;
      const x0 = Math.max(0, Math.floor(sx));
      const x1 = Math.min(src.w - 1, x0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0));
      const c00 = getPx(src, x0, y0), c10 = getPx(src, x1, y0);
      const c01 = getPx(src, x0, y1), c11 = getPx(src, x1, y1);
      const c: number[] = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const top = c00[k] * (1 - fx) + c10[k] * fx;
        const bot = c01[k] * (1 - fx) + c11[k] * fx;
        c[k] = Math.round(top * (1 - fy) + bot * fy);
      }
      setPx(out, x, y, c);
    }
  }
  return out;
}

// ---- Composition (round 2): title, big Melody No. banner, card with rhythm
// marks, rhythm legend, frame — the whole block vertically centred. ----
function compose(src: Img): Img {
  const canvas = makeImg(OUT_W, OUT_H, NAVY_BG);
  const cardBox = findCard(src);
  const card = crop(src, cardBox);
  const cardOutW = 944;
  const cardOutH = Math.round(cardOutW * card.h / card.w);
  const cardOut = scaleBilinear(card, cardOutW, cardOutH);

  const titleH = 7 * 3;
  const bannerH = 72;
  const dividerH = 2;
  const legendH = 7 * 3;
  const blockH = titleH + 18 + bannerH + 28 + cardOutH + 30 + dividerH + 24 + legendH + 8 + legendH;
  const top = Math.round((OUT_H - blockH) / 2);

  const titleY = top;
  const bannerY = titleY + titleH + 18;
  const cardX = Math.round((OUT_W - cardOutW) / 2);
  const cardY = bannerY + bannerH + 28;
  const dividerY = cardY + cardOutH + 30;
  const legend1Y = dividerY + dividerH + 24;
  const legend2Y = legend1Y + legendH + 8;

  // Small title.
  drawCenteredText(canvas, "SYMPHONY - YOUR MELODY", OUT_W / 2, titleY, 3, GOLD_TEXT);

  // Big banner: gold pill, navy text, the Pass number impossible to miss.
  const bannerText = `MELODY NO. ${MELODY_NUMBER}`;
  const bannerTextW = textWidth(bannerText, 7);
  const pillW = bannerTextW + 56;
  const pillX = Math.round((OUT_W - pillW) / 2);
  drawRoundedRect(canvas, pillX, bannerY, pillW, bannerH, 18, GOLD_PILL);
  drawCenteredText(canvas, bannerText, OUT_W / 2, bannerY + Math.round((bannerH - 7 * 7) / 2), 7, NAVY_INK);

  // The card itself.
  for (let y = 0; y < cardOutH; y++) {
    for (let x = 0; x < cardOutW; x++) {
      setPx(canvas, cardX + x, cardY + y, getPx(cardOut, x, y));
    }
  }
  // Rhythm marks under each note, in the empty band above the Play button.
  drawRhythmMarks(canvas, card, cardX, cardY, cardOutW, cardOutH);

  // Divider + rhythm legend.
  fillRect(canvas, Math.round(OUT_W / 2 - 200), dividerY, 400, dividerH, GOLD_TEXT);
  drawCenteredText(canvas, "RHYTHM: 1/2 = HALF BEAT  -  1 = FULL BEAT", OUT_W / 2, legend1Y, 3, GOLD_TEXT);
  drawCenteredText(canvas, "6.0 BEATS IN 2.7 SECONDS", OUT_W / 2, legend2Y, 3, GOLD_TEXT);

  drawFrame(canvas, 8, 3, GOLD_TEXT);
  return canvas;
}

// Encode, shrinking the canvas in steps only if the 1 MiB gate would fail.
// Deterministic: same input always takes the same path.
function encodeUnderLimit(canvas: Img): { png: Buffer; w: number; h: number } {
  let cur = canvas;
  for (;;) {
    const png = encodePng(cur);
    if (png.length <= MAX_BYTES || cur.w <= 512) return { png, w: cur.w, h: cur.h };
    cur = scaleBilinear(cur, Math.round(cur.w * 0.9), Math.round(cur.h * 0.9));
  }
}

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const capturePath = join(here, "capture.png");
  const src = decodePng(readFileSync(capturePath));
  const canvas = compose(src);
  const { png, w, h } = encodeUnderLimit(canvas);
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, "entry.png");
  writeFileSync(outPath, png);
  console.log(`wrote ${outPath} ${w}x${h} ${png.length} bytes`);
}

main();
