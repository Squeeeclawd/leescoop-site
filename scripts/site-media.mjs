// Astro runs this after static output. Keep originals for social previews, provenance and older browsers.
import sharp from 'sharp';
import { copyFile, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const mediaWidths = [240, 520, 960];
const cache = 'node_modules/.cache/leescoop-media';
export async function buildMedia(directory) {
  const out = join(directory, 'media');
  await Promise.all([out, cache].map(d => mkdir(d, { recursive:true })));
  const assets = (await readdir('public/covers')).filter(f => /\.(png|jpg|jpeg)$/i.test(f))
    .map(f => 'public/covers/' + f).concat('public/branding/leescoop-logo.png');
  const work = async () => {
    for (let asset; (asset = assets.pop());) {
      const input = await readFile(asset);
      const key = createHash('sha256').update('webp-q82-v1').update(input).digest('hex');
      for (const width of mediaWidths) {
        const cached = join(cache, key + '-' + width + '.webp');
        if (!await stat(cached).catch(()=>null)) {
          await sharp(input).rotate().resize({width}).webp({quality:82,effort:3}).toFile(cached);
        }
        await copyFile(cached, join(out, basename(asset) + '.' + width + '.webp'));
      }
    }
  };
  await Promise.all(Array.from({length:3},work));
}
export default function media() {
  return {name:'leescoop-responsive-media', hooks:{
    'astro:build:done':async ({dir})=>buildMedia(fileURLToPath(dir))
  }};
}
