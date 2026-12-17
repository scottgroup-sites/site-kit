import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { loadConfig } from "../config.js";
import { PHOTO_MARK, privateDetails } from "../photos.js";

// The saved file is the clean original the build makes every published version from, so it keeps more
// than any screen shows and is compressed as little as is practical for the repository. Saving it
// small or at low quality would compress the photo twice.
const MAX_SIDE = 2880;
const ORIGINAL_QUALITY = 92;

// What the content editor should hear about this photo, for Claude to pass on in its own words.
// Width decides where a photo stays sharp: a full-width spot on a high-resolution laptop shows about
// 2880 pixels, on a standard screen about 1440.
export function photoAdvice(width, removed = []) {
  const larger = "If this isn't the original from the camera or photographer (a screenshot, or a copy saved from a website or a message), ask for the larger original.";
  const sharp =
    width >= 2400 ? ["It's large enough to look sharp anywhere on the site, on every screen."]
    : width >= 1600 ? ["It looks sharp in most spots. In a full-width spot it can look slightly soft on a high-resolution laptop.", larger]
    : width >= 800 ? ["It's sharp in a spot up to about half the page wide, and too small for a full-width spot.", larger]
    : ["It's only big enough for a small spot, such as a card or a portrait.", larger];
  return [
    ...sharp,
    ...(removed.length ? [`The file said ${removed.join(" and ")}. That was removed, so visitors can't see it (location and camera details never go on the site).`] : []),
    "Confirm, if nobody has yet: the right to use the photo, and consent from anyone recognisable in it.",
    "Show it in place in the preview and say which page and spot it's in.",
  ];
}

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
  let source;
  try {
    source = await sharp(input).metadata();
  } catch {
    return { ok: false, message: "That file isn't a photo format site-kit can read. Save or export it as a JPEG first (iPhone HEIC photos included)." };
  }
  const removed = await privateDetails(readFileSync(input));
  mkdirSync(dir, { recursive: true });
  const info = await sharp(input)
    .rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: ORIGINAL_QUALITY, chromaSubsampling: "4:4:4", mozjpeg: true })
    .withExif({ IFD0: { Software: PHOTO_MARK } })
    .toFile(out);
  const kb = Math.round(statSync(out).size / 1024);
  const tag = `<img src="/assets/img/${name}.jpg" width="${info.width}" height="${info.height}" alt="DESCRIBE THE PHOTO" loading="lazy">`;
  return { ok: true, message: `Saved src/assets/img/${name}.jpg (${info.width}×${info.height}, ${kb} KB). This is the original; the build makes the smaller files visitors download.`, tag, tell: photoAdvice(source.autoOrient?.width ?? source.width, removed) };
}
