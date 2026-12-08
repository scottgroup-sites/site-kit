import { copyFile, mkdir, readdir, readFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { eleventyImageTransformPlugin } from "@11ty/eleventy-img";

// Every local photo on a page is served in several widths and in AVIF and WebP, with the
// original format as the fallback. The browser picks the smallest file that is sharp on the
// visitor's screen, so phones stop downloading desktop-sized photos. Pages keep a plain
// <img src="/assets/img/name.jpg" ...>; the build rewrites it into a <picture>.
export const IMAGE_WIDTHS = [480, 800, 1200, 1600];
export const IMAGE_FORMATS = ["avif", "webp", "auto"];
export const IMAGE_URL_PATH = "/assets/img/sized/";

// Generated files are kept between builds (Netlify and Cloudflare keep node_modules), so only new
// or changed photos are encoded. Only the files the built pages use are copied into the site.
export const IMAGE_CACHE_DIR = join("node_modules", ".cache", "site-kit", "images");

const SKIP_EXT = new Set([".svg", ".gif"]);
const isExternal = (src) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src);

// What site-kit leaves alone: SVG and GIF files, data: and external URLs, images inside a <picture>
// someone wrote by hand, and anything marked eleventy:ignore. Photos shown before scrolling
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
      img.attrs = { ...attrs, "eleventy:widths": IMAGE_WIDTHS.join(",") };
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

export function addResponsiveImages(eleventyConfig, { cacheDir = join(process.cwd(), IMAGE_CACHE_DIR) } = {}) {
  // Rewriting <img> tags means Eleventy re-serializes every page. Without this, attributes written
  // without a value (hidden, download, crossorigin) come out as hidden="", which the html check rejects.
  eleventyConfig.htmlTransformer.setPosthtmlProcessOptions({ recognizeNoValueAttribute: true });

  // Runs before eleventy-img's own step (priority -1): higher priorities run first.
  eleventyConfig.htmlTransformer.addPosthtmlPlugin("html", prepareImages, { priority: 1 });

  eleventyConfig.addPlugin(eleventyImageTransformPlugin, {
    widths: IMAGE_WIDTHS,
    formats: IMAGE_FORMATS,
    urlPath: IMAGE_URL_PATH,
    outputDir: cacheDir,
    // A missing photo keeps its original src; the links check then names the page and the file.
    failOnError: false,
    filenameFormat: (id, src, width, format) => `${basename(src, extname(src)).toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${id}-${width}.${format}`,
    sharpJpegOptions: { quality: 78, mozjpeg: true },
    sharpWebpOptions: { quality: 75 },
    sharpAvifOptions: { quality: 50 },
    sharpPngOptions: { compressionLevel: 9, palette: true },
    htmlOptions: { imgAttributes: { decoding: "async" } },
  });

  eleventyConfig.on("eleventy.after", async ({ directories }) => {
    await copyUsedImages(cacheDir, directories.output);
  });
}
