import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

// Native brand-asset edit and deterministic photographic compositing, NOT AI
// image generation. Reuse the real logo's vector contour and alpha unchanged.
const root = fileURLToPath(new URL('../../', import.meta.url));
const photo = path.join(root, 'src/renderer/assets/suite-landscape.jpg');
const mark = path.join(root, 'src/renderer/assets/xinying-logo.svg');
const output = path.join(root, 'src/renderer/assets/floating-logo-lake.webp');
const evidence = path.join(root, 'artifacts/floating-ui-fixes-20261213');
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const W = 2400, H = 1000;
fs.mkdirSync(evidence, { recursive: true });

// Keep the supplied mark's metallic lighting; change the existing gold material
// to the approved cool silver. The SVG provides genuine alpha, no guessed mask.
const face = await sharp(mark, { density: 240 }).resize({ width: 760 })
  .greyscale().linear(1.12, 10).tint({ r: 183, g: 210, b: 218 })
  .trim({ background: '#00000000', threshold: 1 }).png().toBuffer();
const fm = await sharp(face).metadata();
const { data: alpha } = await sharp(face).extractChannel('alpha').raw().toBuffer({ resolveWithObject: true });
const sidePixels = Buffer.alloc(fm.width * fm.height * 4);
for (let p = 0; p < alpha.length; p++) {
  sidePixels[p * 4] = 63; sidePixels[p * 4 + 1] = 91; sidePixels[p * 4 + 2] = 99; sidePixels[p * 4 + 3] = alpha[p];
}
const side = await sharp(sidePixels, { raw: { width: fm.width, height: fm.height, channels: 4 } }).png().toBuffer();
const depth = 7, layers = [];
for (let d = depth; d > 0; d--) layers.push({ input: side, left: d, top: d });
layers.push({ input: face, left: 0, top: 0 });
const dimensional = await sharp({ create: { width: fm.width + depth, height: fm.height + depth, channels: 4, background: '#00000000' } })
  .composite(layers).png().toBuffer();
const logo = await sharp(dimensional).resize({ width: 630 }).png().toBuffer();
await sharp(logo).toFile(path.join(evidence, 'original-logo-matte.png'));
const lm = await sharp(logo).metadata();
const left = Math.round((W - lm.width) / 2), top = 164, waterline = top + lm.height;
const base = await sharp(photo).resize(W, H, { fit: 'cover', position: 'centre' }).toBuffer();
const reflectionHeight = Math.round(lm.height * .48);
const mirrored = await sharp(logo).flip().resize(lm.width, reflectionHeight, { fit: 'fill' }).blur(.7).raw().toBuffer();
const water = await sharp(base).removeAlpha().raw().toBuffer();
const reflected = Buffer.alloc(lm.width * reflectionHeight * 4);
for (let y = 0; y < reflectionHeight; y++) {
  const t = y / reflectionHeight;
  const shift = Math.round(Math.sin(y * .28) * (1.1 + t * 5) + Math.sin(y * .079) * t * 2);
  const ripple = .83 + .17 * Math.cos(y * 1.31);
  for (let x = 0; x < lm.width; x++) {
    const sx = x + shift; if (sx < 0 || sx >= lm.width) continue;
    const s = (y * lm.width + sx) * 4, d = (y * lm.width + x) * 4;
    const wp = ((Math.min(H - 1, waterline + y) * W) + left + x) * 3;
    const detail = .8 + .2 * (water[wp + 1] / 255);
    reflected[d] = Math.round(mirrored[s] * .78);
    reflected[d + 1] = Math.round(mirrored[s + 1] * .90);
    reflected[d + 2] = mirrored[s + 2];
    reflected[d + 3] = Math.round(mirrored[s + 3] * .52 * Math.pow(1 - t, 1.55) * ripple * detail);
  }
}
const reflection = await sharp(reflected, { raw: { width: lm.width, height: reflectionHeight, channels: 4 } }).png().toBuffer();
const contact = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><filter id="b"><feGaussianBlur stdDeviation="14 4"/></filter></defs><ellipse cx="${W / 2 + 24}" cy="${waterline + 4}" rx="204" ry="7" fill="#073d43" opacity=".28" filter="url(#b)"/><ellipse cx="${W / 2 + 15}" cy="${waterline + 3}" rx="254" ry="8" fill="none" stroke="#bbf0ef" stroke-width="1.4" opacity=".16"/></svg>`);
await sharp(base).composite([
  { input: reflection, left, top: waterline + 1 },
  { input: contact },
  { input: logo, left, top },
]).webp({ quality: 94, effort: 6 }).toFile(output);
const metadata = { method: 'native vector-logo material edit and deterministic lake-photo compositing; no image model or API used',
  sourcePhoto: { path: 'suite-landscape.jpg', sha256: sha(photo) },
  sourceLogo: { path: 'xinying-logo.svg', sha256: sha(mark) },
  output: { path: path.relative(root, output).replaceAll('\\', '/'), sha256: sha(output), width: W, height: H },
  placement: { centredHorizontally: true, logo: { left, top, width: lm.width, height: lm.height }, waterline, reflectionHeight },
  invariants: ['Original source images retained', 'Original vector logo contour and alpha retained', 'Cool silver material, no gold', 'Reflection vertically mirrored, ripple-displaced and distance-faded', 'No user/account data used'] };
fs.writeFileSync(output + '.json', JSON.stringify(metadata, null, 2) + '\n');
console.log(JSON.stringify(metadata, null, 2));
