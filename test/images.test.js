import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { buildSite } from "../src/runner/build.js";
import { createPageLoader, builtPages, fileForUrl } from "../src/runner/pages.js";
import { validateConfig } from "../src/config.js";
import * as performance from "../src/checks/performance.js";
import { shouldResize } from "../src/eleventy/images.js";
import { copyDemo } from "./helpers.js";

const photo = (width, height = Math.round(width * 0.66)) =>
  sharp({ create: { width, height, channels: 3, background: { r: 120, g: 150, b: 110 } } }).jpeg({ quality: 80 }).toBuffer();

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
