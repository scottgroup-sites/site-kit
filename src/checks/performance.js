import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import sharp from "sharp";

export const id = "performance";
export const browser = false;

const WEB_IMAGES = [".jpg", ".jpeg", ".png", ".webp", ".avif", ".svg", ".gif"];
const ANY_IMAGE = [...WEB_IMAGES, ".bmp", ".tif", ".tiff", ".heic", ".heif"];
const KB = 1024;
const fmt = (bytes) => `${Math.round(bytes / KB)} KB`;
const isExternal = (src) => /^(https?:)?\/\//i.test(src);

// Page weight is counted as a phone downloads it: a 390px-wide screen at 3x, so photos are
// picked from their srcset at the smallest width of at least 1170px, in the first format offered.
export const PHONE_PIXELS = 1170;
// A photo wider than this with no smaller versions makes phones download far more than they show.
const PHOTO_NEEDS_SIZES = 800;
const RASTER = [".jpg", ".jpeg", ".png", ".webp", ".avif"];

// The two rules a stylesheet needs so a photo in <picture> lays out as a lone <img> would.
// display: contents removes the <picture> box, which makes its <source> elements children of the
// photo's parent for layout: in a flex or grid parent each one is an item and takes a gap. Browsers
// don't hide <source> by themselves, so the second rule does (picture > source, picture source or
// plain source all count).
const PICTURE_CONTENTS = /picture[^{}]*\{[^}]*display\s*:\s*contents/i;
const SOURCE_HIDDEN = /(?<![\w.#-])source(?![\w-])[^{}]*\{[^}]*display\s*:\s*none/i;
// site-kit's own stylesheet for flags and photo boxes. It is review tooling a site can't trim, and only pages that
// still show a flag or a photo box link it, so it stays out of the CSS budget.
const REVIEW_CSS = "/assets/site-kit/review.css";
const PICTURE_RULES = "picture { display: contents; } picture > source { display: none; }";

export function parseSrcset(srcset) {
  return String(srcset ?? "").split(",").map((part) => part.trim().split(/\s+/)).filter(([url]) => url)
    .map(([url, d]) => ({ url, w: d?.endsWith("w") ? parseInt(d, 10) : null }));
}

// The file a phone downloads for this <img>: the srcset candidate for PHONE_PIXELS, taken from the
// first <source> of an enclosing <picture> (the most efficient format) when there is one.
export function phoneSource(img) {
  const picture = img.parentElement?.localName === "picture" ? img.parentElement : null;
  const source = picture?.querySelector("source[srcset]");
  const candidates = parseSrcset((source ?? img).getAttribute("srcset"));
  const sized = candidates.filter((c) => c.w).sort((a, b) => a.w - b.w);
  if (!sized.length) return candidates[0]?.url ?? img.getAttribute("src");
  return (sized.find((c) => c.w >= PHONE_PIXELS) ?? sized[sized.length - 1]).url;
}

const widthCache = new Map();
async function pixelWidth(file) {
  if (!widthCache.has(file)) widthCache.set(file, await sharp(readFileSync(file)).metadata().then((m) => m.width ?? 0, () => 0));
  return widthCache.get(file);
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

export async function run({ pages, loadPage, fileForUrl, outDir, config }) {
  const { budgets, budgetLabels } = config;
  const problems = [];
  let usesPicture = false;
  for (const page of pages) {
    const doc = loadPage(page);
    if (doc.querySelector("picture")) usesPicture = true;
    const p = (message) => problems.push({ page, message });
    const htmlBytes = statSync(fileForUrl(page)).size;
    if (htmlBytes > budgets.htmlPerPage) p(`The HTML is ${fmt(htmlBytes)} (budget ${budgetLabels.htmlPerPage}); split the page or trim repeated markup.`);
    const local = new Set();
    const add = (src) => { if (src && !src.startsWith("data:") && !isExternal(src)) local.add(src.split(/[?#]/)[0]); };
    doc.querySelectorAll("script[src]").forEach((s) => add(s.getAttribute("src")));
    doc.querySelectorAll('link[rel="stylesheet"][href]').forEach((l) => add(l.getAttribute("href")));
    for (const img of doc.querySelectorAll("img")) {
      const src = img.getAttribute("src");
      add(phoneSource(img));
      if (!img.hasAttribute("width") || !img.hasAttribute("height")) p(`<img src="${src}"> needs width and height so the page doesn't jump while loading.`);
      if (!img.hasAttribute("alt")) p(`<img src="${src}"> has no alt attribute (use alt="" only if the image is purely decorative).`);
      const inPicture = img.parentElement?.localName === "picture";
      if (src && !isExternal(src) && !src.startsWith("data:") && !inPicture && !img.hasAttribute("srcset") && RASTER.includes(extname(src.split(/[?#]/)[0]).toLowerCase())) {
        const file = fileForUrl(src.split(/[?#]/)[0]);
        const width = existsSync(file) ? await pixelWidth(file) : 0;
        if (width > PHOTO_NEEDS_SIZES) p(`<img src="${src}"> is ${width}px wide with no smaller versions, so phones download the full photo. site-kit makes them when the build's responsiveImages option is on; remove eleventy:ignore if the photo has it.`);
      }
    }
    doc.querySelectorAll("iframe").forEach((f) => { if (f.getAttribute("loading") !== "lazy") p(`<iframe src="${f.getAttribute("src")}"> should have loading="lazy".`); });
    doc.querySelectorAll("video[autoplay], audio[autoplay]").forEach((m) => p(`A <${m.localName}> autoplays; let visitors start media themselves.`));
    for (const link of doc.querySelectorAll('link[rel="stylesheet"][href*="fonts.googleapis.com"]')) {
      for (const m of link.getAttribute("href").matchAll(/family=([^:&]+)/g)) {
        const family = decodeURIComponent(m[1]).replace(/\+/g, " ");
        if (!config.fonts.includes(family)) p(`Loads the font "${family}", which isn't in site-kit.config.js. Use the site's design fonts.`);
      }
    }
    let total = htmlBytes;
    for (const src of local) {
      const file = fileForUrl(src);
      if (existsSync(file) && statSync(file).isFile()) total += statSync(file).size;
    }
    if (total > budgets.pageTotal) p(`The page weight on a phone is ${fmt(total)} (budget ${budgetLabels.pageTotal}); use fewer or smaller photos.`);
  }
  let css = 0;
  let js = 0;
  let pictureContents = false;
  let sourceHidden = false;
  for (const file of walk(outDir)) {
    const ext = extname(file).toLowerCase();
    const rel = file.slice(outDir.length).replace(/\\/g, "/").replace(/^\/?/, "/");
    if (ext === ".css") {
      if (rel !== REVIEW_CSS) css += statSync(file).size;
      const text = readFileSync(file, "utf8");
      if (PICTURE_CONTENTS.test(text)) pictureContents = true;
      if (SOURCE_HIDDEN.test(text)) sourceHidden = true;
    }
    if (ext === ".js") js += statSync(file).size;
    if (!ANY_IMAGE.includes(ext)) continue;
    if (!WEB_IMAGES.includes(ext)) problems.push({ page: "(site)", message: `${rel}: ${ext} isn't a web image format; convert it with site-kit add-photo.` });
    const size = statSync(file).size;
    if (size > budgets.imageFile) problems.push({ page: "(site)", message: `${rel} is ${fmt(size)} (budget ${budgetLabels.imageFile}); prepare it with site-kit add-photo.` });
  }
  if (usesPicture && !pictureContents) problems.push({ page: "(site)", message: `Pages show photos in <picture> (site-kit's phone-sized versions), but no stylesheet sets picture { display: contents; }. Add ${PICTURE_RULES} next to the img rule, so each photo lays out as a lone <img> would.` });
  else if (usesPicture && !sourceHidden) problems.push({ page: "(site)", message: "Pages show photos in <picture> (site-kit's phone-sized versions), but no stylesheet sets picture > source { display: none; }. Add it next to the picture rule: with display: contents, each <source> counts as an item of a flex or grid parent and takes a gap, which widens rows, wraps menus and leaves empty grid cells." });
  if (css > budgets.cssTotal) problems.push({ page: "(site)", message: `CSS totals ${fmt(css)} (budget ${budgetLabels.cssTotal}).` });
  if (js > budgets.jsTotal) problems.push({ page: "(site)", message: `JavaScript totals ${fmt(js)} (budget ${budgetLabels.jsTotal}).` });
  return problems;
}
