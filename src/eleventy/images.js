import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { eleventyImageTransformPlugin } from "@11ty/eleventy-img";
import sharp from "sharp";
import { DEFAULT_BUDGETS, parseSize } from "../config.js";

// Every local photo on a page is served in several widths and in AVIF and WebP, with the
// original format as the fallback. The browser picks the smallest file that is sharp on the
// visitor's screen, so phones stop downloading desktop-sized photos. Pages keep a plain
// <img src="/assets/img/name.jpg" ...>; the build rewrites it into a <picture>.
//
// File size is the limit, not width. At the same file size, a photo with a pixel for every pixel of
// the screen at low quality looks better than a narrower one at high quality, because stretching
// loses more than compression does. So widths go up to a dense laptop's full screen, and each file's
// quality is lowered until it fits the limit. Nothing is enlarged.
export const IMAGE_WIDTHS = [480, 800, 1200, 1600, 2200, 2880];
// PNG is for logos and charts, where lower quality shows as banding instead of saving much.
const PNG_WIDTHS = IMAGE_WIDTHS.filter((w) => w <= 1600);
export const IMAGE_FORMATS = ["avif", "webp", "auto"];
export const IMAGE_URL_PATH = "/assets/img/sized/";

// Generated files are kept between builds (Netlify keeps node_modules), so only new
// or changed photos are encoded. Only the files the built pages use are copied into the site.
export const IMAGE_CACHE_DIR = join("node_modules", ".cache", "site-kit", "images");

// Where quality starts for each format (up to 800px, up to 1600px, wider), and the floor the target
// size can push it to. Wider versions mostly go to dense screens, which hide more compression. The
// formats' scales aren't comparable: AVIF at 45 looks about like JPEG at 70.
const QUALITY = {
  avif: { start: [50, 45, 40], floor: 30 },
  webp: { start: [75, 68, 60], floor: 45 },
  jpeg: { start: [78, 70, 60], floor: 40 },
};
const LOWEST_QUALITY = 5;
// Part of every generated file's name. Change it when a change here should re-encode every photo:
// the cache is keyed by name, and functions aren't part of the name otherwise.
const RECIPE = "fit-1";

const encode = (image, format, quality) =>
  image.clone()[format]({ quality, ...(format === "jpeg" && { mozjpeg: true }) }).toBuffer();

export function startQuality(format, width) {
  const [small, medium, wide] = QUALITY[format].start;
  return width <= 800 ? small : width <= 1600 ? medium : wide;
}

// Encodes at the starting quality, then lowers it until the file fits: down to the floor for
// `target`, and below the floor only if the file would still break `max`, the site's image budget.
export async function encodeWithin(image, format, width, { target, max }) {
  let quality = startQuality(format, width);
  let buffer = await encode(image, format, quality);
  for (const [limit, lowest] of [[Math.min(target, max), QUALITY[format].floor], [max, LOWEST_QUALITY]]) {
    while (buffer.length > limit && quality > lowest) {
      // Size falls by roughly 5% for each point of quality, which gets close in one or two steps.
      const step = Math.max(1, Math.floor(Math.log(buffer.length / limit) / 0.05));
      quality = Math.max(lowest, quality - step);
      buffer = await encode(image, format, quality);
    }
  }
  return { buffer, quality };
}

const SKIP_EXT = new Set([".svg", ".gif"]);
const isExternal = (src) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src);

// What site-kit leaves alone: SVG and GIF files, data: and external URLs, images inside a <picture>
// someone wrote by hand, and anything marked eleventy:ignore.
// Photos without a sizes attribute get sizes="100vw": on a phone, where the saving matters, photos
// are close to the screen's width. (eleventy-img would give lazy photos sizes="auto", but browsers
// then lay the photo out as 300px wide until it loads, which shrinks any photo whose box takes its
// width from the photo.) A page can still set its own sizes, "auto" included.
export function shouldResize(attrs = {}) {
  const src = attrs.src;
  if (!src || isExternal(src)) return false;
  return !SKIP_EXT.has(extname(src.split(/[?#]/)[0]).toLowerCase());
}

function prepareImages() {
  return (tree) => {
    const ignore = (node) => {
      node.attrs = { ...node.attrs, "eleventy:ignore": "" };
    };
    tree.match({ tag: "picture" }, (picture) => {
      tree.match.call(picture, { tag: "img" }, (img) => {
        ignore(img);
        img._siteKitSeen = true;
        return img;
      });
      return picture;
    });
    tree.match({ tag: "img" }, (img) => {
      if (img._siteKitSeen) {
        delete img._siteKitSeen;
        return img;
      }
      const attrs = img.attrs ?? {};
      if ("eleventy:ignore" in attrs) return img;
      if (!shouldResize(attrs)) {
        ignore(img);
        return img;
      }
      // eleventy-img would otherwise read width="…" (which every photo has, to stop the page
      // jumping) as the only width to make.
      const widths = /\.png(?:[?#]|$)/i.test(attrs.src) ? PNG_WIDTHS : IMAGE_WIDTHS;
      img.attrs = { ...attrs, "eleventy:widths": widths.join(",") };
      if (!attrs.sizes) img.attrs.sizes = "100vw";
      return img;
    });
    return tree;
  };
}

async function htmlFiles(dir) {
  const out = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await htmlFiles(full)));
    else if (e.name.endsWith(".html")) out.push(full);
  }
  return out;
}

// Copies the generated files that built pages refer to from the cache into the output folder.
export async function copyUsedImages(cacheDir, outDir) {
  const pattern = new RegExp(`${IMAGE_URL_PATH.replace(/[/.]/g, "\\$&")}([^"'\\s,)?#]+)`, "g");
  const used = new Set();
  for (const file of await htmlFiles(outDir)) {
    for (const m of (await readFile(file, "utf8")).matchAll(pattern)) used.add(m[1]);
  }
  if (!used.size) return 0;
  const target = join(outDir, ...IMAGE_URL_PATH.split("/").filter(Boolean));
  await mkdir(target, { recursive: true });
  let copied = 0;
  for (const name of used) {
    try {
      await copyFile(join(cacheDir, name), join(target, name));
      copied++;
    } catch {
      // Not generated (yet); the links check reports a page that points at a missing file.
    }
  }
  return copied;
}

async function photoFiles(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await photoFiles(full)));
    else if (e.isFile() && LIMITED_FORMATS[extname(e.name).toLowerCase()]) out.push(full);
  }
  return out;
}

const LIMITED_FORMATS = { ".jpg": "jpeg", ".jpeg": "jpeg", ".webp": "webp", ".avif": "avif" };

// The site's source folder keeps large, clean originals, and passthrough copy puts them in the built
// site. Any over the budget is replaced there by a limited copy at the same address, so nobody
// downloads the original and links, stylesheets and share images that point at it keep working.
// Returns how many were replaced.
export async function limitPublishedPhotos(outDir, cacheDir, max) {
  let replaced = 0;
  for (const file of await photoFiles(outDir)) {
    if ((await stat(file)).size <= max) continue;
    const format = LIMITED_FORMATS[extname(file).toLowerCase()];
    const original = await readFile(file);
    const key = createHash("sha256").update(original).update(`${RECIPE} ${max}`).digest("hex").slice(0, 16);
    const cached = join(cacheDir, `${key}${extname(file).toLowerCase()}`);
    let limited = await readFile(cached).catch(() => null);
    if (!limited) {
      const meta = await sharp(original).metadata().catch(() => null);
      // Animations would lose their movement, and unreadable files can't be helped here: both stay
      // as they are, and the performance check reports them.
      if (!meta || meta.pages > 1) continue;
      let { width } = meta;
      // Lower quality first; only a photo that can't fit at the floor gets smaller dimensions.
      do {
        const image = sharp(original).rotate().resize({ width, withoutEnlargement: true }).keepIccProfile();
        limited = (await encodeWithin(image, format, width, { target: max, max: Infinity })).buffer;
        width = Math.round(width * 0.8);
      } while (limited.length > max && width > 200);
      await mkdir(cacheDir, { recursive: true });
      await writeFile(cached, limited);
    }
    await writeFile(file, limited);
    replaced++;
  }
  return replaced;
}

const DEFAULT_LIMITS = Object.fromEntries(Object.entries(DEFAULT_BUDGETS).map(([k, v]) => [k, parseSize(v)]));

export function addResponsiveImages(eleventyConfig, { cacheDir = join(process.cwd(), IMAGE_CACHE_DIR), budgets = DEFAULT_LIMITS } = {}) {
  const limits = { target: budgets.photoFile, max: budgets.imageFile };
  // eleventy-img calls these for each file it makes, with that file's details as `this`.
  const fit = (format) => async function (image) {
    return (await encodeWithin(image, format, this.width, limits)).buffer;
  };

  // Rewriting <img> tags means Eleventy re-serializes every page. Without this, attributes written
  // without a value (hidden, download, crossorigin) come out as hidden="", which the html check rejects.
  eleventyConfig.htmlTransformer.setPosthtmlProcessOptions({ recognizeNoValueAttribute: true });

  // Runs before eleventy-img's own step (priority -1): higher priorities run first.
  eleventyConfig.htmlTransformer.addPosthtmlPlugin("html", prepareImages, { priority: 1 });

  eleventyConfig.addPlugin(eleventyImageTransformPlugin, {
    widths: IMAGE_WIDTHS,
    // A photo whose own width falls between two steps also gets a version at its own width, if that's
    // at least 20% wider than the step below. Closer than that, the sharpness gained isn't worth the
    // extra markup on every page.
    minimumThreshold: 1.2,
    formats: IMAGE_FORMATS,
    urlPath: IMAGE_URL_PATH,
    outputDir: cacheDir,
    // A missing photo keeps its original src; the links check then names the page and the file.
    failOnError: false,
    filenameFormat: (id, src, width, format) => `${basename(src, extname(src)).toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${id}-${width}.${format}`,
    formatHooks: { avif: fit("avif"), webp: fit("webp"), jpeg: fit("jpeg") },
    manualCacheKey: `${RECIPE} ${limits.target} ${limits.max}`,
    sharpPngOptions: { compressionLevel: 9, palette: true },
    htmlOptions: { imgAttributes: { decoding: "async" } },
  });

  eleventyConfig.on("eleventy.after", async ({ directories }) => {
    await copyUsedImages(cacheDir, directories.output);
    await limitPublishedPhotos(directories.output, join(cacheDir, "published"), limits.max);
  });
}
