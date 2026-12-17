import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import sharp from "sharp";

// How site-kit knows a photo came through add-photo: the command writes this into the file's
// "Software" detail. It travels with the file, so moving or renaming a photo changes nothing.
export const PHOTO_MARK = "site-kit add-photo";
// Photos a site had before it used the mark, recorded once by `site-kit sync`. By fingerprint, so a
// new photo saved over an old one counts as new.
export const PHOTO_LIST = ".site-kit/photos.json";
// Formats photos come in. PNG, SVG and GIF are for logos and drawings.
const PHOTO_EXT = new Set([".jpg", ".jpeg", ".webp", ".avif"]);

export const hasMark = (buffer) => buffer.subarray(0, 64 * 1024).includes(PHOTO_MARK);
export const fingerprint = (buffer) => createHash("sha256").update(buffer).digest("hex").slice(0, 16);

// Every photo file in the site's source folder: { rel, buffer }.
export function sourcePhotos(root) {
  const out = [];
  const walk = (rel) => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.name === "node_modules") continue;
      const child = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(child);
      else if (e.isFile() && PHOTO_EXT.has(extname(e.name).toLowerCase())) out.push({ rel: child, buffer: readFileSync(join(root, child)) });
    }
  };
  if (existsSync(join(root, "src"))) walk("src");
  return out;
}

// Files in src/ that are new or changed since the last commit, or none if this isn't a git repo.
function uncommitted(root) {
  const r = spawnSync("git", ["status", "--porcelain", "-z", "--untracked-files=all", "--no-renames", "--", "src"], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) return new Set();
  const top = spawnSync("git", ["rev-parse", "--show-prefix"], { cwd: root, encoding: "utf8" }).stdout.trim();
  return new Set(r.stdout.split("\0").filter(Boolean).map((l) => l.slice(3)).map((f) => (f.startsWith(top) ? f.slice(top.length) : f)));
}

// Only committed photos count as already on the site: one copied in just before the first sync is new.
export function photoListSource(root) {
  const fresh = uncommitted(root);
  const photos = Object.fromEntries(sourcePhotos(root).filter((p) => !hasMark(p.buffer) && !fresh.has(p.rel)).map((p) => [p.rel, fingerprint(p.buffer)]));
  const note = "Photos this site had before site-kit checked how photos are added. Written once by site-kit sync; new photos go through add-photo and never belong here.";
  return `${JSON.stringify({ note, photos }, null, 2)}\n`;
}

// The recorded photos as { path: fingerprint }, or null if sync hasn't recorded them yet.
export function readPhotoList(root) {
  const file = join(root, PHOTO_LIST);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")).photos ?? {};
  } catch {
    throw new Error(`${PHOTO_LIST} can't be read. Restore it from git.`);
  }
}

// The tag numbers in a photo's main EXIF list, which is all it takes to see what else it holds.
function exifTags(exif) {
  const start = exif.subarray(0, 6).toString("latin1") === "Exif\0\0" ? 6 : 0;
  const tiff = exif.subarray(start);
  const little = tiff.subarray(0, 2).toString("latin1") === "II";
  const u16 = (at) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  const tags = new Set();
  try {
    const at = u32(4);
    for (let i = 0, n = u16(at); i < n; i++) tags.add(u16(at + 2 + i * 12));
  } catch {
    // cut short or damaged: use what was readable
  }
  return tags;
}

const TAG_MAKE = 0x010f;
const TAG_MODEL = 0x0110;
const TAG_GPS = 0x8825;

// Details an image shouldn't be published with, in words that fit "still says …".
// Takes the file's contents, not its path: on Windows, sharp keeps files it opened by path locked,
// and then the checks can't delete their temporary build.
export async function privateDetails(buffer) {
  const meta = await sharp(buffer).metadata().catch(() => ({}));
  const tags = meta.exif ? exifTags(meta.exif) : new Set();
  const xmp = meta.xmp ? meta.xmp.toString("utf8") : "";
  const found = [];
  if (tags.has(TAG_GPS) || /exif:GPS(Latitude|Longitude)/.test(xmp)) found.push("where it was taken");
  if (tags.has(TAG_MAKE) || tags.has(TAG_MODEL) || /tiff:(Make|Model)\b/.test(xmp)) found.push("which camera or phone took it");
  return found;
}
