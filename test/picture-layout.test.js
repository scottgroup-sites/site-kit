import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { launchBrowser } from "../src/runner/browser.js";
import { createPageLoader, builtPages, fileForUrl } from "../src/runner/pages.js";
import { validateConfig } from "../src/config.js";
import * as performance from "../src/checks/performance.js";
import { KIT_ROOT } from "./helpers.js";

// A photo as the build writes it (<picture> with an AVIF and a WebP <source>) must take exactly the
// room a lone <img> takes. With only picture { display: contents; } it doesn't in a flex or grid
// parent: the <source> elements become items of that parent, and each one takes a gap.
const GAP = 14;
const BOXES = `
  .flex { display: inline-flex; gap: ${GAP}px; }
  .grid { display: inline-grid; grid-template-columns: repeat(2, 60px); gap: ${GAP}px; }
  img { display: block; }`;

let browser, tmp, png;
before(async () => {
  browser = await launchBrowser();
  tmp = mkdtempSync(join(tmpdir(), "site-kit-picture-"));
  const buffer = await sharp({ create: { width: 60, height: 40, channels: 3, background: { r: 120, g: 150, b: 110 } } }).png().toBuffer();
  png = `data:image/png;base64,${buffer.toString("base64")}`;
});
after(async () => {
  await browser?.close();
  rmSync(tmp, { recursive: true, force: true });
});

const img = () => `<img src="${png}" width="60" height="40" alt="Photo">`;
const picture = () => `<picture><source type="image/avif" srcset="${png} 60w" sizes="100vw"><source type="image/webp" srcset="${png} 60w" sizes="100vw">${img()}</picture>`;

async function measure(css) {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><style>${css}${BOXES}</style>
    <div id="flex-img" class="flex">${img()}<span>Name</span></div>
    <div id="flex-picture" class="flex">${picture()}<span>Name</span></div>
    <div id="grid-img" class="grid">${img()}${img()}</div>
    <div id="grid-picture" class="grid">${picture()}${picture()}</div>`);
  const sizes = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("div[id]")].map((d) => {
    const r = d.getBoundingClientRect();
    return [d.id, { width: r.width, height: r.height }];
  })));
  await page.close();
  return sizes;
}

async function checkMessages(css) {
  const out = mkdtempSync(join(tmp, "site-"));
  const files = {
    "index.html": `<!doctype html><html lang="en"><head><title>T</title><link rel="stylesheet" href="/s.css"></head><body>${'<picture><source type="image/avif" srcset="/a.avif"><img src="/a.png" width="60" height="40" alt="A"></picture>'}</body></html>`,
    "a.png": "x",
    "a.avif": "x",
    "s.css": css,
  };
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(out, rel)), { recursive: true });
    writeFileSync(join(out, rel), content);
  }
  const { config } = validateConfig({ site: { url: "https://www.example.com" } });
  const ctx = { root: out, outDir: out, config, pages: builtPages(out), loadPage: createPageLoader(out), fileForUrl: (u) => fileForUrl(out, u) };
  return (await performance.run(ctx)).map((f) => f.message).filter((m) => /<picture>/.test(m));
}

test("picture { display: contents } alone: each <source> takes a gap in a flex or grid parent, and the check says so", async () => {
  const css = "picture { display: contents; }";
  const sizes = await measure(css);
  // If this stops failing in a future browser, <source> is hidden by default and the rule can go.
  assert.equal(sizes["flex-picture"].width, sizes["flex-img"].width + 2 * GAP, "two <source> elements, two extra gaps");
  assert.ok(sizes["grid-picture"].height > sizes["grid-img"].height, "the <source> elements fill grid cells and push photos onto new rows");
  const messages = await checkMessages(css);
  assert.equal(messages.length, 1, messages.join("\n"));
  assert.match(messages[0], /picture > source \{ display: none; \}/);
  assert.match(messages[0], /gap/);
});

for (const [name, css] of [
  ["the init stylesheet", readFileSync(join(KIT_ROOT, "templates", "init", "styles.css"), "utf8")],
  ["the demo site's stylesheet", readFileSync(join(KIT_ROOT, "fixtures", "demo-site", "src", "assets", "css", "styles.css"), "utf8")],
  ["minified rules", "picture{display:contents}picture>source{display:none}"],
]) {
  test(`${name}: a photo in <picture> takes the room of a lone <img>, and the check passes`, async () => {
    const sizes = await measure(css);
    assert.deepEqual(sizes["flex-picture"], sizes["flex-img"]);
    assert.deepEqual(sizes["grid-picture"], sizes["grid-img"]);
    assert.deepEqual(await checkMessages(css), []);
  });
}
