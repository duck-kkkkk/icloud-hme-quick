import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve('extension/icons');
fs.mkdirSync(outDir, { recursive: true });

// Precompute CRC32 table for PNG chunks.
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Signed distance to a rounded box centered at (cx, cy).
function sdRoundBox(x, y, cx, cy, hx, hy, r) {
  const dx = Math.abs(x - cx) - (hx - r);
  const dy = Math.abs(y - cy) - (hy - r);
  const out = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return out + inside - r;
}

// Signed distance to a line segment from (ax, ay) to (bx, by).
function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h);
}

// Crisp iCloud-inspired cloud silhouette + subtle mail flap inside.
function sdCloud(nx, ny) {
  const c1 = Math.hypot(nx - 0.50, ny - 0.44) - 0.195;
  const c2 = Math.hypot(nx - 0.31, ny - 0.54) - 0.145;
  const c3 = Math.hypot(nx - 0.69, ny - 0.55) - 0.135;
  const base = sdRoundBox(nx, ny, 0.50, 0.59, 0.255, 0.095, 0.085);
  return Math.min(c1, c2, c3, base);
}

function samplePixel(nx, ny) {
  // Apple-style squircle background in normalized [0, 1] space.
  const pad = 0.04;
  const half = 0.5 - pad;
  const dBg = sdRoundBox(nx, ny, 0.5, 0.5, half, half, 0.22);
  if (dBg > 0.02) return [0, 0, 0, 0];

  const bgAlpha = 1 - smoothstep(-0.008, 0.008, dBg);

  // Diagonal luminous Apple-blue gradient (#38BDF8 -> #0A84FF -> #0058D6).
  const t = clamp((nx * 0.45 + ny * 0.85) - 0.1, 0, 1);
  let r, g, b;
  if (t < 0.5) {
    const k = t * 2;
    r = 56 + (10 - 56) * k;
    g = 189 + (132 - 189) * k;
    b = 248 + (255 - 248) * k;
  } else {
    const k = (t - 0.5) * 2;
    r = 10 + (0 - 10) * k;
    g = 132 + (88 - 132) * k;
    b = 255 + (214 - 255) * k;
  }

  // Subtle inner top glow for dimensional depth.
  const glow = Math.exp(-((nx - 0.36) ** 2 + (ny - 0.18) ** 2) / 0.16) * 0.16;
  r = clamp(r + glow * 255, 0, 255);
  g = clamp(g + glow * 255, 0, 255);
  b = clamp(b + glow * 255, 0, 255);

  // Subtle drop shadow beneath the white cloud.
  const dShadow = sdCloud(nx, ny - 0.025);
  const shadowMask = (1 - smoothstep(-0.02, 0.035, dShadow)) * 0.22;
  r *= 1 - shadowMask;
  g *= 1 - shadowMask;
  b *= 1 - shadowMask;

  // Crisp white cloud.
  const dCloud = sdCloud(nx, ny);
  const cloudMask = 1 - smoothstep(-0.009, 0.009, dCloud);
  if (cloudMask > 0) {
    // Soft vertical white shading inside the cloud.
    const cr = 255 - ny * 6;
    const cg = 255 - ny * 4;
    const cb = 255;
    r = r * (1 - cloudMask) + cr * cloudMask;
    g = g * (1 - cloudMask) + cg * cloudMask;
    b = b * (1 - cloudMask) + cb * cloudMask;

    // Clean blue envelope chevron tucked inside the lower cloud body.
    const vLeft = sdSegment(nx, ny, 0.36, 0.515, 0.50, 0.605);
    const vRight = sdSegment(nx, ny, 0.64, 0.515, 0.50, 0.605);
    const dV = Math.min(vLeft, vRight) - 0.022;
    const vMask = (1 - smoothstep(-0.008, 0.008, dV)) * cloudMask;
    if (vMask > 0) {
      r = r * (1 - vMask) + 10 * vMask;
      g = g * (1 - vMask) + 122 * vMask;
      b = b * (1 - vMask) + 255 * vMask;
    }
  }

  return [r, g, b, bgAlpha * 255];
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = size <= 32 ? 6 : 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const nx = (x + (sx + 0.5) / ss) / size;
          const ny = (y + (sy + 0.5) / ss) / size;
          const [sr, sg, sb, sa] = samplePixel(nx, ny);
          r += sr * sa;
          g += sg * sa;
          b += sb * sa;
          a += sa;
        }
      }
      const samples = ss * ss;
      const outA = a / samples;
      const idx = (y * size + x) * 4;
      if (outA > 0.001) {
        rgba[idx] = Math.round(clamp(r / a, 0, 255));
        rgba[idx + 1] = Math.round(clamp(g / a, 0, 255));
        rgba[idx + 2] = Math.round(clamp(b / a, 0, 255));
        rgba[idx + 3] = Math.round(clamp(outA, 0, 255));
      }
    }
  }
  return encodePng(size, size, rgba);
}

for (const size of [16, 32, 48, 128]) {
  const png = renderIcon(size);
  const file = path.join(outDir, `icon${size}.png`);
  fs.writeFileSync(file, png);
  console.log(`Generated ${path.relative(process.cwd(), file)} (${png.length} bytes)`);
}
