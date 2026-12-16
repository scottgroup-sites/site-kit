import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { loadConfig } from "../config.js";

// The saved file is the clean original the build makes every published version from, so it keeps more
// than any screen shows and is compressed as little as is practical for the repository. Saving it
// small or at low quality would compress the photo twice.
const MAX_SIDE = 2880;
const ORIGINAL_QUALITY = 92;

export async function addPhoto({ root, input, name: rawName }) {
  if (!input || !rawName) return { ok: false, message: "Usage: site-kit add-photo <path-to-photo> <name>   (e.g. front-porch)" };
  const name = rawName.toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!name) return { ok: false, message: "Choose a name with letters or numbers, e.g. front-porch." };
  if (!existsSync(input)) return { ok: false, message: `Can't find the photo: ${input}` };
  try {
    await loadConfig(root);
  } catch (err) {
    return { ok: false, message: err.message };
  }
  const dir = join(root, "src", "assets", "img");
  const out = join(dir, `${name}.jpg`);
  if (existsSync(out)) return { ok: false, message: `src/assets/img/${name}.jpg already exists. Choose a different name.` };
  try {
    await sharp(input).metadata();
  } catch {
    return { ok: false, message: "That file isn't a photo format site-kit can read. Save or export it as a JPEG first (iPhone HEIC photos included)." };
  }
  mkdirSync(dir, { recursive: true });
  const info = await sharp(input)
    .rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: ORIGINAL_QUALITY, chromaSubsampling: "4:4:4", mozjpeg: true })
    .toFile(out);
  const kb = Math.round(statSync(out).size / 1024);
  const tag = `<img src="/assets/img/${name}.jpg" width="${info.width}" height="${info.height}" alt="DESCRIBE THE PHOTO" loading="lazy">`;
  return { ok: true, message: `Saved src/assets/img/${name}.jpg (${info.width}×${info.height}, ${kb} KB). This is the original; the build makes the smaller files visitors download.`, tag };
}
