import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

// Deterministic compositing of the ORIGINAL light-ribbon PNG, not a redrawn mark.
// Remove the black canvas by screen blending at night and continuous filament
// alpha in daylight, not binary thresholding, filled masks or a vector substitute.
const root = fileURLToPath(new URL('../../', import.meta.url));
const photo = path.join(root, 'src/renderer/assets/suite-landscape.jpg');
const mark = path.join(root, 'src/renderer/assets/dashboard-logo-reference.png');
const daytime = process.argv.includes('--day');
const output = path.join(root, `src/renderer/assets/floating-logo-lake-flow${daytime ? '-day' : ''}.webp`);
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const W = 2400, H = 1000;
const clamp = (n, min = 0, max = 1) => Math.min(max, Math.max(min, n));
const smooth = (a, b, n) => { const t = clamp((n - a) / (b - a)); return t * t * (3 - 2 * t); };

// Daytime keeps the original blue sky, green mountains and turquoise water.
// Only the night variant receives blue-hour grading. Both share the exact same
// original-PNG light ribbon, geometry and reflection; no remote image is used.
const pixels = await sharp(photo).resize(W, H, { fit: 'fill' }).removeAlpha().raw().toBuffer();
if (!daytime) {
// A sky-connected colour mask prevents blue-grey mountain faces being painted
// pink. Merely keying on blue hue creates false holes in distant rock/snow.
const skyMask = new Uint8Array(W * H), queue = new Int32Array(W * H);
let head = 0, tail = 0;
const isSky = p => {
  if (p < 0 || p >= W * Math.floor(H * .53) || skyMask[p]) return false;
  const i = p * 3, r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
  const cloudArea = p % W > W * .74;
  const neutralCloud = cloudArea && (p < W * H * .10 || (p < W * H * .17 && b > 163 && b > r - 8 && b > g - 8));
  return (b > 165 && b - r > 20 && b - g > 4) || neutralCloud;
};
for (let x = 0; x < W; x++) if (isSky(x)) { skyMask[x] = 255; queue[tail++] = x; }
while (head < tail) {
  const p = queue[head++], x = p % W;
  for (const n of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) {
    if (isSky(n)) { skyMask[n] = 255; queue[tail++] = n; }
  }
}
const skyAlpha = await sharp(skyMask, { raw: { width: W, height: H, channels: 1 } }).blur(2.5).greyscale().raw().toBuffer();
for (let y = 0; y < H; y++) {
  const v = y / H;
  for (let x = 0; x < W; x++) {
    const p = (y * W + x) * 3;
    const [r, g, b] = [pixels[p], pixels[p + 1], pixels[p + 2]].map(n => n / 255);
    const l = Math.pow(.2126 * r + .7152 * g + .0722 * b, 1.35);
    const sky = skyAlpha[y * W + x] / 255;
    const water = smooth(.51, .60, v);
    const horizon = Math.exp(-Math.pow((v - .35) / .22, 2));
    const vignette = 1 - .24 * Math.pow(Math.abs(x / W - .5) * 2, 1.8);
    const mountain = [7 + l * 31, 12 + l * 38, 21 + l * 47];
    const skyColor = [30 + horizon * 110, 51 + horizon * 45, 83 + horizon * 39];
    const lake = [16 + l * 14, 27 + l * 18, 45 + l * 24];
    for (let c = 0; c < 3; c++) {
      const landSky = mountain[c] * (1 - sky) + skyColor[c] * sky;
      pixels[p + c] = Math.round((landSky * (1 - water) + lake[c] * water) * vignette);
    }
  }
}
}
const base = await sharp(pixels, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();

// Preserve every filament and the empty interior of the supplied PNG. Continuous
// black-level subtraction only removes the original near-black paper/noise.
const logoWidth = 1080;
const { data: rawLogo, info: li } = await sharp(mark).resize({ width: logoWidth }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
for (let p = 0; p < rawLogo.length; p++) rawLogo[p] = clamp(Math.round((rawLogo[p] - 7) * 1.13), 0, 255);
const logo = await sharp(rawLogo, { raw: { width: li.width, height: li.height, channels: 3 } }).png().toBuffer();
// On daylight rock and water, pure additive light loses the blue filaments.
// Continuous, unpremultiplied light coverage gives the same PNG real alpha,
// retaining the original strands without a binary cutout or filled-in interior.
// The daylight-only white finish is deliberate: blue strands disappear against
// the turquoise water, whereas a brighter pearl-white core remains legible.
async function daylightFilaments(input) {
  const { data, info } = await sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rgba = Buffer.alloc(info.width * info.height * 4);
  for (let p = 0; p < info.width * info.height; p++) {
    const s = p * 3, d = p * 4;
    const light = Math.max(data[s], data[s + 1], data[s + 2]) / 255;
    const coverage = clamp(Math.pow(light, .55) * 1.12) * smooth(0, .07, light);
    if (!coverage) continue;
    for (let c = 0; c < 3; c++) {
      const original = clamp(data[s + c] / coverage, 0, 255);
      const white = [250, 253, 255][c];
      rgba[d + c] = Math.round(original * .2 + white * .8);
    }
    rgba[d + 3] = Math.round(coverage * 255);
  }
  return sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}
// The real hero uses object-fit:cover. Reserve its top/bottom centre-crop band
// so neither the desktop panorama nor compact window clips the light ribbon.
const left = Math.round((W - li.width) / 2), top = 118;
// Bottom of the visible light-ribbon contour, not the padded PNG canvas.
const waterline = 660, reflectionHeight = 285;
const cropTop = 35, cropBottom = waterline - top;
const reflectionSource = await sharp(logo).extract({ left: 0, top: cropTop, width: li.width, height: cropBottom - cropTop })
  .flip().resize(li.width, reflectionHeight, { fit: 'fill' }).blur(1.7).raw().toBuffer();
const reflected = Buffer.alloc(li.width * reflectionHeight * 3);
for (let y = 0; y < reflectionHeight; y++) {
  const t = y / reflectionHeight;
  const shift = Math.round(Math.sin(y * .31) * (1.8 + t * 9) + Math.sin(y * .077) * (1 + t * 5));
  const fade = (daytime ? .9 : .46) * Math.pow(1 - t, daytime ? 1.1 : 1.65) * (.90 + .10 * Math.cos(y * 1.37));
  for (let x = 0; x < li.width; x++) {
    const sx = x + shift; if (sx < 0 || sx >= li.width) continue;
    const s = (y * li.width + sx) * 3, d = (y * li.width + x) * 3;
    for (let c = 0; c < 3; c++) reflected[d + c] = Math.round(reflectionSource[s + c] * fade);
  }
}
const reflection = await sharp(reflected, { raw: { width: li.width, height: reflectionHeight, channels: 3 } }).png().toBuffer();
const glowInput = daytime ? await sharp(logo).greyscale().png().toBuffer() : logo;
const glow = await sharp(glowInput).blur(15).linear(daytime ? .72 : .62).png().toBuffer();
const bloom = await sharp(glowInput).blur(4).linear(daytime ? .58 : .48).png().toBuffer();
const ambient = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><radialGradient id="light"><stop stop-color="#9cdbff" stop-opacity=".42"/><stop offset=".35" stop-color="#74bfff" stop-opacity=".18"/><stop offset="1" stop-color="#457fff" stop-opacity="0"/></radialGradient><radialGradient id="water"><stop stop-color="#bceaff" stop-opacity=".58"/><stop offset=".32" stop-color="#68b7f8" stop-opacity=".26"/><stop offset="1" stop-color="#64a3ef" stop-opacity="0"/></radialGradient></defs><ellipse cx="1200" cy="455" rx="555" ry="390" fill="url(#light)"/><ellipse cx="1200" cy="773" rx="435" ry="132" fill="url(#water)"/></svg>`);
await sharp(base).composite([
  { input: ambient, blend: 'screen' },
  { input: daytime ? await daylightFilaments(reflection) : reflection, left, top: waterline + 2, blend: daytime ? 'over' : 'screen' },
  { input: glow, left, top, blend: 'screen' },
  { input: bloom, left, top, blend: 'screen' },
  { input: daytime ? await daylightFilaments(logo) : logo, left, top, blend: daytime ? 'over' : 'screen' },
]).webp({ quality: 95, effort: 6 }).toFile(output);
const metadata = {
  method: `deterministic original-PNG ${daytime ? 'continuous-alpha filament compositing with original daylight photograph' : 'screen compositing with photographic blue-hour grading'}; no image model or API used`,
  theme: daytime ? 'light' : 'dark',
  ...(daytime ? { daylightFinish: { whiteMix: .8, alphaPower: .55, alphaGain: 1.12, glow: .72, bloom: .58, reflectionFalloff: 1.1 } } : {}),
  sourcePhoto: { path: path.basename(photo), sha256: sha(photo) },
  sourceLogo: { path: path.basename(mark), sha256: sha(mark), originalPreserved: true, vectorSubstitution: false },
  output: { path: path.relative(root, output).replaceAll('\\', '/'), sha256: sha(output), width: W, height: H },
  placement: { centredHorizontally: true, logoCanvas: { left, top, width: li.width, height: li.height }, waterline, reflectionHeight },
  invariants: ['Original PNG light-ribbon geometry retained; daylight-only white finish', 'No opaque metallic face or extruded vector', 'Light-only compositing preserves empty interior and fine strands', 'Water reflection mirrored, ripple-displaced and distance-faded', 'Original sources and previous silver composite retained', 'No user/account data or network used'],
};
fs.writeFileSync(output + '.json', JSON.stringify(metadata, null, 2) + '\n');
console.log(JSON.stringify(metadata, null, 2));
