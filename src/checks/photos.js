import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import sharp from "sharp";
import { fingerprint, hasMark, privateDetails, readPhotoList, sourcePhotos } from "../photos.js";
import { parseSrcset } from "./performance.js";

export const id = "photos";
export const browser = true;

const PUBLISHED = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);
// How many screen pixels one pixel of the photo may cover on a standard screen before it looks
// clearly soft. High-resolution screens need two or three times more, so this only catches photos
// that look soft everywhere.
const MAX_STRETCH = 1.5;
const SCREENS = [{ width: 1440, height: 900 }, { width: 375, height: 812 }];

const FIX = "Find the original file, add it with `npx --no site-kit add-photo \"<file>\" <name>`, use the tag it prints, and delete this copy";

// Photos in the source folder that neither add-photo nor sync's one-time list knows about.
async function unknownPhotos(root) {
  const list = readPhotoList(root);
  const known = new Set(Object.values(list ?? {}));
  const problems = [];
  for (const { rel, buffer } of sourcePhotos(root)) {
    if (hasMark(buffer) || known.has(fingerprint(buffer))) continue;
    // See-through images are logos and cut-outs; add-photo would fill the background in.
    if ((await sharp(buffer).metadata().catch(() => ({}))).hasAlpha) continue;
    const before = list ? "" : " If it was on the site before site-kit 1.3.0, run `npx --no site-kit sync` once instead, which records the photos already here.";
    problems.push({ page: "(site)", message: `${rel} wasn't added with add-photo. ${FIX}.${before}` });
  }
  return problems;
}

async function publishedDetails(outDir) {
  const problems = [];
  for (const e of readdirSync(outDir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || !PUBLISHED.has(extname(e.name).toLowerCase())) continue;
    const file = join(e.parentPath, e.name);
    const details = await privateDetails(readFileSync(file));
    const rel = file.slice(outDir.length).replace(/\\/g, "/").replace(/^\/?/, "/");
    if (details.length) problems.push({ page: "(site)", message: `${rel} still says ${details.join(" and ")}, and anyone who downloads it can read that. ${FIX}.` });
  }
  return problems;
}

// The name a photo has in the source folder: sized versions are <name>-<hash>-<width>.<ext>.
const sourceName = (url) => basename(url).replace(/\.\w+$/, "").replace(url.includes("/sized/") ? /-[\w-]{10}-\d+$/ : /$^/, "");

async function stretchedPhotos({ pages, browser: chrome, serverUrl, fileForUrl, root }) {
  const old = new Set(Object.keys(readPhotoList(root) ?? {}).map((rel) => basename(rel).replace(/\.\w+$/, "")));
  const sizes = new Map();
  const size = async (file) => {
    if (!sizes.has(file)) sizes.set(file, existsSync(file) ? await sharp(readFileSync(file)).metadata().catch(() => null) : null);
    return sizes.get(file);
  };
  const problems = [];
  for (const page of pages) {
    const context = await chrome.newContext({ viewport: SCREENS[0] });
    // Outside fonts, maps and videos don't change how large photos are, and waiting for them is slow.
    await context.route((url) => url.origin !== new URL(serverUrl).origin, (route) => route.abort());
    const tab = await context.newPage();
    await tab.goto(serverUrl + page, { waitUntil: "load" });
    const worst = new Map();
    for (const screen of SCREENS) {
      await tab.setViewportSize(screen);
      const shown = await tab.evaluate(() => [...document.querySelectorAll("img")].map((img) => {
        const source = img.parentElement?.localName === "picture" ? img.parentElement.querySelector("source[srcset]") : null;
        return {
          src: img.getAttribute("src"), srcset: (source ?? img).getAttribute("srcset"),
          width: img.clientWidth, height: img.clientHeight, fit: getComputedStyle(img).objectFit,
        };
      }));
      for (const { src, srcset, width, height, fit } of shown) {
        // The widest version there is: its size is the photo's own, up to the widest the build makes.
        const url = parseSrcset(srcset).filter((c) => c.w).sort((a, b) => b.w - a.w)[0]?.url ?? src;
        if (!url || !width || !height || /^(data:|(https?:)?\/\/)/i.test(url) || !PUBLISHED.has(extname(url.split(/[?#]/)[0]).toLowerCase())) continue;
        const real = await size(fileForUrl(url.split(/[?#]/)[0]));
        if (!real?.width || !real.height) continue;
        const sides = [width / real.width, height / real.height];
        const stretch = fit === "contain" || fit === "scale-down" ? Math.min(...sides) : Math.max(...sides);
        if (fit !== "none" && stretch > MAX_STRETCH && stretch > (worst.get(url)?.stretch ?? 0)) worst.set(url, { stretch, real, shownWidth: Math.round(real.width * stretch) });
      }
    }
    await context.close();
    for (const [url, { real, shownWidth }] of worst) {
      const name = sourceName(url);
      const message = `The photo "${name}" is ${real.width}px wide but shown as if it were ${shownWidth}px, so it looks soft. Ask for a larger original, or use it somewhere smaller.`;
      problems.push({ page, message, ...(old.has(name) && { level: "warn" }) });
    }
  }
  return problems;
}

export async function run(ctx) {
  return [...await unknownPhotos(ctx.root), ...await publishedDetails(ctx.outDir), ...await stretchedPhotos(ctx)];
}
