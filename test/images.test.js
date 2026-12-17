import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { buildSite } from "../src/runner/build.js";
import { createPageLoader, builtPages, fileForUrl } from "../src/runner/pages.js";
import { validateConfig } from "../src/config.js";
import * as performance from "../src/checks/performance.js";
import { encodeWithin, limitPublishedPhotos, shouldResize, startQuality } from "../src/eleventy/images.js";
import { copyDemo } from "./helpers.js";

const photo = (width, height = Math.round(width * 0.66)) =>
  sharp({ create: { width, height, channels: 3, background: { r: 120, g: 150, b: 110 } } }).jpeg({ quality: 80 }).toBuffer();
// Random detail, the hardest thing to compress: stands in for a photo full of leaves.
const leafy = (width, height = Math.round(width * 0.66)) =>
  sharp({ create: { width, height, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 30 } } });
const KB = 1024;

test("shouldResize: local photos only", () => {
  assert.equal(shouldResize({ src: "/assets/img/porch.jpg" }), true);
  assert.equal(shouldResize({ src: "/assets/img/logo.svg" }), false);
  assert.equal(shouldResize({ src: "/assets/img/spinner.gif" }), false);
  assert.equal(shouldResize({ src: "https://example.org/a.jpg" }), false);
  assert.equal(shouldResize({ src: "//example.org/a.jpg" }), false);
  assert.equal(shouldResize({ src: "data:image/png;base64,AAAA" }), false);
  assert.equal(shouldResize({}), false);
});

test("build: photos become <picture> with phone-to-desktop widths; other images and markup are untouched", async () => {
  const root = copyDemo("images-build");
  writeFileSync(join(root, "src", "assets", "img", "porch.jpg"), await photo(1600));
  writeFileSync(join(root, "src", "assets", "img", "unused.jpg"), await photo(900));
  const page = join(root, "src", "about", "index.njk");
  writeFileSync(page, readFileSync(page, "utf8") + [
    '\n<img src="/assets/img/porch.jpg" width="1600" height="1056" alt="The front porch" loading="lazy">',
    '<img src="/assets/img/porch.jpg" width="1600" height="1056" alt="The porch again" class="hero">',
    '<picture><source media="(min-width: 60em)" srcset="/assets/img/porch.jpg"><img src="/assets/img/porch.jpg" width="1600" height="1056" alt="Hand-made"></picture>',
    '<p hidden>Kept as written</p>\n',
  ].join("\n"));
  const r = buildSite(root, { mode: "hide" });
  assert.ok(r.ok, r.output);
  const html = readFileSync(join(r.outDir, "about", "index.html"), "utf8");

  const pictures = [...html.matchAll(/<picture>([\s\S]*?)<\/picture>/g)].map((m) => m[1]);
  const made = pictures.filter((p) => p.includes('type="image/avif"'));
  assert.equal(made.length, 2, "both plain <img> photos are rewritten");
  for (const p of made) {
    assert.match(p, /type="image\/webp"/);
    for (const w of [480, 800, 1200, 1600]) assert.match(p, new RegExp(`/assets/img/sized/porch-[\\w-]+-${w}\\.avif ${w}w`));
  }
  for (const p of made) assert.match(p, /sizes="100vw"/, "photos default to the screen width");
  assert.ok(!html.includes('sizes="auto"'), "never sizes=auto by default: it lays photos out at 300px until they load");
  assert.match(made[0], /loading="lazy"/);
  assert.match(made[1], /class="hero"/);
  assert.match(html, /<source media="\(min-width: 60em\)" srcset="\/assets\/img\/porch.jpg"><img src="\/assets\/img\/porch.jpg"/, "a hand-made <picture> is left alone");
  assert.match(html, /<img src="\/assets\/img\/logo.svg"/, "SVG stays as it is");
  assert.match(html, /<p hidden>Kept as written<\/p>/, "attributes without a value keep their form");
  assert.ok(!html.includes("eleventy:"), "no build-only attributes left in the page");

  const sized = readdirSync(join(r.outDir, "assets", "img", "sized"));
  assert.ok(sized.some((f) => /^porch-.+-480\.avif$/.test(f)));
  assert.ok(!sized.some((f) => f.startsWith("unused-")), "only files the pages use are copied");
  assert.ok(existsSync(join(root, "node_modules", ".cache", "site-kit", "images")), "generated files are cached for the next build");
  rmSync(r.outDir, { recursive: true, force: true });
});

test("build: responsiveImages: false leaves <img> tags as written", async () => {
  const root = copyDemo("images-off");
  writeFileSync(join(root, "src", "assets", "img", "porch.jpg"), await photo(1600));
  const configPath = join(root, "eleventy.config.js");
  writeFileSync(configPath, readFileSync(configPath, "utf8").replace("placeholders: []", "placeholders: [], responsiveImages: false"));
  const page = join(root, "src", "about", "index.njk");
  writeFileSync(page, readFileSync(page, "utf8") + '\n<img src="/assets/img/porch.jpg" width="1600" height="1056" alt="The front porch" loading="lazy">\n');
  const r = buildSite(root, { mode: "hide" });
  assert.ok(r.ok, r.output);
  const html = readFileSync(join(r.outDir, "about", "index.html"), "utf8");
  assert.match(html, /<img src="\/assets\/img\/porch.jpg" width="1600"/);
  assert.ok(!html.includes("<picture>"));
  rmSync(r.outDir, { recursive: true, force: true });
});

const doc = (body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>T</title></head><body><main id="main">${body}</main></body></html>`;

function site(files, raw = {}) {
  const out = mkdtempSync(join(tmpdir(), "site-kit-images-"));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(out, rel, ".."), { recursive: true });
    writeFileSync(join(out, rel), content);
  }
  const { config } = validateConfig({ site: { url: "https://www.example.com" }, ...raw });
  return { root: out, outDir: out, config, pages: builtPages(out), loadPage: createPageLoader(out), fileForUrl: (u) => fileForUrl(out, u) };
}

test("performance: page weight counts the version a phone downloads", async () => {
  const srcset = (fmt) => [480, 800, 1200, 1600].map((w) => `/s/p-${w}.${fmt} ${w}w`).join(", ");
  const ctx = site({
    "index.html": doc(`<picture><source type="image/avif" srcset="${srcset("avif")}" sizes="auto"><img src="/s/p-480.jpeg" srcset="${srcset("jpeg")}" sizes="auto" width="1600" height="1056" alt="Porch" loading="lazy"></picture>`),
    "s/p-480.avif": Buffer.alloc(10 * 1024),
    "s/p-1200.avif": Buffer.alloc(40 * 1024),
    "s/p-1600.avif": Buffer.alloc(900 * 1024),
    "s/p-480.jpeg": Buffer.alloc(900 * 1024),
  }, { budgets: { pageTotal: "100 KB", imageFile: "1 MB" } });
  assert.equal(performance.phoneSource(ctx.loadPage("/").querySelector("img")), "/s/p-1200.avif");
  const messages = (await performance.run(ctx)).map((f) => f.message);
  assert.ok(!messages.some((m) => /page weight/.test(m)), messages.join("\n"));
});

test("performance: <picture> needs picture { display: contents } and picture > source { display: none } in a stylesheet", async () => {
  const page = doc('<picture><source type="image/avif" srcset="/a.avif"><img src="/a.jpg" width="10" height="10" alt="A"></picture>');
  const without = site({ "index.html": page, "a.jpg": await photo(10), "a.avif": "x", "s.css": "img { display: block; }" });
  const about = async (ctx) => (await performance.run(ctx)).map((f) => f.message).filter((m) => /<picture>/.test(m));
  const first = await about(without);
  assert.equal(first.length, 1, first.join("\n"));
  assert.match(first[0], /picture \{ display: contents; \} picture > source \{ display: none; \}/, "one message asks for both rules");
  // Rules for other things named "source" don't count; picture source and plain source do.
  for (const css of ["picture{display:contents}", "picture{display:contents}.open-source{display:none}", "picture{display:contents}#source{display:none}", "picture{display:contents}picture>source{display:block}"]) {
    const messages = await about(site({ "index.html": page, "a.jpg": await photo(10), "a.avif": "x", "s.css": css }));
    assert.equal(messages.length, 1, css);
    assert.match(messages[0], /no stylesheet sets picture > source \{ display: none; \}/, css);
  }
  for (const css of ["img{display:block}picture{display:contents}picture>source{display:none}", "picture { display: contents; }\npicture source { display: none; }", "source{display:none}picture{display:contents}"]) {
    assert.deepEqual(await about(site({ "index.html": page, "a.jpg": await photo(10), "a.avif": "x", "s.css": css })), [], css);
  }
});

test("performance: a wide photo with no smaller versions is reported; small images and SVG are not", async () => {
  const ctx = site({
    "index.html": doc('<img src="/wide.jpg" width="1600" height="1056" alt="Wide"><img src="/small.jpg" width="600" height="396" alt="Small"><img src="/logo.svg" width="160" height="40" alt="Logo">'),
    "wide.jpg": await photo(1600),
    "small.jpg": await photo(600),
    "logo.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="40"></svg>',
  });
  const messages = (await performance.run(ctx)).map((f) => f.message);
  const unsized = messages.filter((m) => /no smaller versions/.test(m));
  assert.equal(unsized.length, 1, messages.join("\n"));
  assert.match(unsized[0], /<img src="\/wide.jpg"> is 1600px wide/);
});

test("startQuality: wider versions start lower, because they mostly go to dense screens", () => {
  for (const format of ["avif", "webp", "jpeg"]) {
    assert.ok(startQuality(format, 480) > startQuality(format, 1600), format);
    assert.ok(startQuality(format, 1600) > startQuality(format, 2880), format);
  }
});

test("encodeWithin: an easy photo keeps its starting quality; a detailed one is lowered to fit the limit", async () => {
  const easy = await encodeWithin(sharp(await photo(1200)), "avif", 1200, { target: 150 * KB, max: 300 * KB });
  assert.equal(easy.quality, startQuality("avif", 1200));

  const source = await leafy(700).png().toBuffer();
  const free = await encodeWithin(sharp(source), "webp", 700, { target: 10 * 1024 * KB, max: 10 * 1024 * KB });
  const target = Math.round(free.buffer.length * 0.8);
  const fitted = await encodeWithin(sharp(source), "webp", 700, { target, max: target * 2 });
  assert.ok(fitted.quality < free.quality);
  assert.ok(fitted.buffer.length <= target, `${fitted.buffer.length} > ${target}`);
  assert.equal((await sharp(fitted.buffer).metadata()).width, 700, "size comes from quality, never from shrinking");
});

test("encodeWithin: stops at the quality floor for the target, and goes below it only for the hard limit", async () => {
  const source = await leafy(700).png().toBuffer();
  const floor = await encodeWithin(sharp(source), "avif", 700, { target: 1 * KB, max: 10 * 1024 * KB });
  assert.equal(floor.quality, 30);
  const max = Math.round(floor.buffer.length * 0.8);
  const hard = await encodeWithin(sharp(source), "avif", 700, { target: 1 * KB, max });
  assert.ok(hard.quality < 30);
  assert.ok(hard.buffer.length <= max);
});

test("limitPublishedPhotos: originals over the limit are published as a limited copy; everything else is untouched", async () => {
  const out = mkdtempSync(join(tmpdir(), "site-kit-limit-"));
  const cache = mkdtempSync(join(tmpdir(), "site-kit-limit-cache-"));
  const big = await leafy(1000).jpeg({ quality: 95 }).toBuffer();
  const small = await photo(400);
  const png = await leafy(600).png().toBuffer();
  const put = () => {
    mkdirSync(join(out, "assets", "img"), { recursive: true });
    writeFileSync(join(out, "assets", "img", "big.jpg"), big);
    writeFileSync(join(out, "assets", "img", "small.jpg"), small);
    writeFileSync(join(out, "assets", "img", "graphic.png"), png);
  };
  const max = Math.round(big.length / 3);
  const read = (name) => readFileSync(join(out, "assets", "img", name));
  put();
  assert.equal(await limitPublishedPhotos(out, cache, max), 1);
  assert.ok(read("big.jpg").length <= max);
  const meta = await sharp(read("big.jpg")).metadata();
  assert.equal(meta.format, "jpeg", "the address and format stay the same");
  assert.equal(meta.width, 1000, "keeps its dimensions while quality can do the work");
  assert.deepEqual(read("small.jpg"), small);
  assert.deepEqual(read("graphic.png"), png, "PNG is for graphics; the performance check reports large ones");
  const first = read("big.jpg");
  put();
  await limitPublishedPhotos(out, cache, max);
  assert.deepEqual(read("big.jpg"), first, "the second build reuses the cached copy");
  assert.equal(readdirSync(cache).length, 1);
  rmSync(out, { recursive: true, force: true });
  rmSync(cache, { recursive: true, force: true });
});

test("limitPublishedPhotos: animations and unreadable files are left for the performance check", async () => {
  const out = mkdtempSync(join(tmpdir(), "site-kit-limit-"));
  const frames = [leafy(200, 200), leafy(200, 200)];
  const animated = await sharp(await Promise.all(frames.map((f) => f.png().toBuffer())), { join: { animated: true } }).webp({ quality: 95 }).toBuffer();
  assert.equal((await sharp(animated).metadata()).pages, 2);
  const broken = Buffer.alloc(5000, "x");
  writeFileSync(join(out, "moving.webp"), animated);
  writeFileSync(join(out, "broken.jpg"), broken);
  assert.equal(await limitPublishedPhotos(out, join(out, "cache"), 1 * KB), 0);
  assert.deepEqual(readFileSync(join(out, "moving.webp")), animated);
  assert.deepEqual(readFileSync(join(out, "broken.jpg")), broken);
  rmSync(out, { recursive: true, force: true });
});

test("build: wide originals get wide versions, in-between widths aren't lost, and originals over the budget stay private", async () => {
  const root = copyDemo("images-wide");
  const img = join(root, "src", "assets", "img");
  writeFileSync(join(img, "wide.jpg"), await leafy(3000, 1000).jpeg({ quality: 92 }).toBuffer());
  writeFileSync(join(img, "between.jpg"), await photo(1500));
  writeFileSync(join(img, "chart.png"), await sharp({ create: { width: 2400, height: 800, channels: 3, background: "#336699" } }).png().toBuffer());
  const page = join(root, "src", "about", "index.njk");
  writeFileSync(page, readFileSync(page, "utf8") + [
    '\n<img src="/assets/img/wide.jpg" width="3000" height="1000" alt="Wide" loading="lazy">',
    '<img src="/assets/img/between.jpg" width="1500" height="990" alt="Between" loading="lazy">',
    '<img src="/assets/img/chart.png" width="2400" height="800" alt="Chart" loading="lazy">\n',
  ].join("\n"));
  const r = buildSite(root, { mode: "hide" });
  assert.ok(r.ok, r.output);
  const html = readFileSync(join(r.outDir, "about", "index.html"), "utf8");
  const widths = (name, ext) => [...new Set([...html.matchAll(new RegExp(`/sized/${name}-[\\w-]+-(\\d+)\\.${ext}`, "g"))].map((m) => Number(m[1])))].sort((a, b) => a - b);
  assert.deepEqual(widths("wide", "avif"), [480, 800, 1200, 1600, 2200, 2880]);
  assert.deepEqual(widths("between", "avif"), [480, 800, 1200, 1500], "the photo's own width is kept");
  assert.deepEqual(widths("chart", "png"), [480, 800, 1200, 1600], "PNG graphics stop at 1600");

  const sized = join(r.outDir, "assets", "img", "sized");
  for (const f of readdirSync(sized)) assert.ok(statSync(join(sized, f)).size <= 300 * KB, `${f} is ${statSync(join(sized, f)).size} bytes`);
  const published = join(r.outDir, "assets", "img", "wide.jpg");
  assert.ok(statSync(join(img, "wide.jpg")).size > 300 * KB, "the original in src is untouched");
  assert.ok(statSync(published).size <= 300 * KB, "visitors never get the original");
  rmSync(r.outDir, { recursive: true, force: true });
});
