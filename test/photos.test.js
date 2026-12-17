import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { addPhoto } from "../src/commands/add-photo.js";
import { runTest } from "../src/commands/test.js";
import { syncFiles } from "../src/commands/sync.js";
import { loadConfig } from "../src/config.js";
import { hasMark, PHOTO_LIST, privateDetails } from "../src/photos.js";
import { copyDemo } from "./helpers.js";

const GPS = { IFD0: { Make: "TestPhone" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "1/1 2/1 3/1" } };
const plain = (width, height = Math.round(width * 0.66), background = "#7799aa") => sharp({ create: { width, height, channels: 3, background } });
const jpeg = (...args) => plain(...args).jpeg().toBuffer();
const put = (root, name, buffer) => {
  const file = join(root, "src", "assets", "img", name);
  writeFileSync(file, buffer);
  return file;
};
const show = (root, html) => {
  const page = join(root, "src", "about", "index.njk");
  writeFileSync(page, `${readFileSync(page, "utf8")}\n${html}\n`);
};
const sync = async (root) => syncFiles(root, (await loadConfig(root)).config);
const check = async (root) => {
  const r = await runTest({ root, siteTests: false });
  return { ...r, photos: (r.json.failures ?? []).filter((f) => f.check === "photos").map((f) => f.message) };
};

test("add-photo marks the photo, and a marked photo passes", async () => {
  const root = copyDemo("photos-marked");
  await sync(root);
  const input = join(root, "camera.jpg");
  writeFileSync(input, await plain(3000, 2000).withExif(GPS).jpeg().toBuffer());
  const r = await addPhoto({ root, input, name: "garden" });
  const saved = readFileSync(join(root, "src", "assets", "img", "garden.jpg"));
  assert.ok(hasMark(saved));
  assert.deepEqual(await privateDetails(saved), []);
  show(root, r.tag.replace("DESCRIBE THE PHOTO", "A garden"));
  const result = await check(root);
  assert.equal(result.ok, true, result.report);
});

test("a photo copied in by hand fails, whatever its size; logos don't", async () => {
  const root = copyDemo("photos-by-hand");
  await sync(root);
  put(root, "raw.jpg", await jpeg(300));
  put(root, "logo.png", await plain(300).png().toBuffer());
  put(root, "mark.webp", await sharp({ create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } } }).webp().toBuffer());
  const { photos } = await check(root);
  assert.equal(photos.length, 1, photos.join("\n"));
  assert.match(photos[0], /^src\/assets\/img\/raw\.jpg wasn't added with add-photo/);
  assert.match(photos[0], /original/);
});

test("sync records the photos a site already has, once; replacing one under the same name counts as new", async () => {
  const root = copyDemo("photos-existing");
  const file = put(root, "old.jpg", await jpeg(300));
  const before = await check(root);
  assert.match(before.photos.join("\n"), /site-kit sync/, "says what to do when nothing is recorded yet");

  const changes = await sync(root);
  assert.ok(changes.some((c) => c.path === PHOTO_LIST && c.action === "create"));
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(root, PHOTO_LIST), "utf8")).photos), ["src/assets/img/old.jpg"]);
  assert.deepEqual((await check(root)).photos, []);

  renameSync(file, join(root, "src", "assets", "img", "renamed.jpg"));
  assert.deepEqual((await check(root)).photos, [], "moving a photo doesn't make it new");

  put(root, "renamed.jpg", await jpeg(300, 200, "#aa5533"));
  put(root, "another.jpg", await jpeg(320));
  assert.deepEqual(await sync(root), [], "a later sync never excuses new photos");
  assert.equal((await check(root)).photos.length, 2);
});

test("sync doesn't excuse a photo that was copied in but never committed", async () => {
  const root = copyDemo("photos-uncommitted");
  const git = (...args) => assert.equal(spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: root }).status, 0, args.join(" "));
  put(root, "old.jpg", await jpeg(300));
  put(root, "swapped.jpg", await jpeg(310));
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "Start");
  put(root, "swapped.jpg", await jpeg(330));
  put(root, "copied in.jpg", await jpeg(340));
  await sync(root);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(root, PHOTO_LIST), "utf8")).photos), ["src/assets/img/old.jpg"]);
  assert.equal((await check(root)).photos.length, 2);
});

test("published images with camera or location details fail, even ones the site already had", async () => {
  const root = copyDemo("photos-private");
  put(root, "located.jpg", await plain(300).withExif(GPS).jpeg().toBuffer());
  put(root, "camera.png", await plain(300).withExif({ IFD0: { Model: "TestCam" } }).png().toBuffer());
  await sync(root);
  const { photos } = await check(root);
  assert.equal(photos.length, 2, photos.join("\n"));
  assert.ok(photos.some((m) => /located\.jpg.*where it was taken/.test(m)), photos.join("\n"));
  assert.ok(photos.some((m) => /camera\.png.*camera/.test(m)), photos.join("\n"));
});

test("the checks never hold the built site's images open, which stops Windows deleting the folder", async () => {
  const root = copyDemo("photos-unlocked");
  await sync(root);
  const input = join(root, "in.jpg");
  writeFileSync(input, await jpeg(1300));
  const r = await addPhoto({ root, input, name: "garden" });
  show(root, r.tag.replace("DESCRIBE THE PHOTO", "A garden"));
  sharp.cache(false); // lets go of anything earlier tests opened
  sharp.cache({ memory: 50, files: 20, items: 100 });
  await check(root);
  assert.equal(sharp.cache().files.current, 0);
});

test("privateDetails reads location from XMP too, and ignores harmless details", async () => {
  const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="1,2N"/></rdf:RDF></x:xmpmeta>';
  assert.deepEqual(await privateDetails(await plain(50).withXmp(xmp).jpeg().toBuffer()), ["where it was taken"]);
  assert.deepEqual(await privateDetails(await plain(50).withExif({ IFD0: { Software: "Editor", Copyright: "Example" } }).jpeg().toBuffer()), []);
  assert.deepEqual(await privateDetails(Buffer.from("not an image")), []);
});

test("a new photo stretched well past its size fails; one the site already had is a warning", async () => {
  const tag = (name) => `<img src="/assets/img/${name}.jpg" width="1200" height="800" alt="A garden" loading="lazy">`;
  // The build gives each photo its real size, so it's the site's styles that stretch one.
  const fill = (root) => writeFileSync(join(root, "src/assets/css/styles.css"), `${readFileSync(join(root, "src/assets/css/styles.css"), "utf8")}\nmain img { width: 100%; }\n`);
  const fresh = copyDemo("photos-stretched-new");
  fill(fresh);
  await sync(fresh);
  const input = join(fresh, "tiny.jpg");
  writeFileSync(input, await jpeg(300, 200));
  await addPhoto({ root: fresh, input, name: "tiny" });
  show(fresh, tag("tiny"));
  const bad = await check(fresh);
  assert.equal(bad.photos.length, 1, bad.report);
  assert.match(bad.photos[0], /tiny.*300px wide.*larger original/);

  const old = copyDemo("photos-stretched-old");
  fill(old);
  put(old, "tiny.jpg", await jpeg(300, 200));
  await sync(old);
  show(old, tag("tiny"));
  const warned = await check(old);
  assert.equal(warned.ok, true, warned.report);
  assert.match(warned.json.warnings.join("\n"), /\/about\/.*tiny.*300px wide/);
  assert.match(warned.report, /Warnings:/);
});

test("add-photo says what to tell the content editor: sharp enough for where, rights, and what was removed", async () => {
  const root = copyDemo("photos-tell");
  const add = async (name, width, exif) => {
    const input = join(root, `${name}-in.jpg`);
    const image = plain(width);
    writeFileSync(input, await (exif ? image.withExif(exif) : image).jpeg().toBuffer());
    return (await addPhoto({ root, input, name })).tell.join("\n");
  };
  const big = await add("big", 3000, GPS);
  assert.match(big, /sharp anywhere/);
  assert.match(big, /location/);
  assert.match(big, /right to use/);
  assert.match(big, /consent/);
  assert.doesNotMatch(big, /larger original/);
  assert.match(await add("medium", 1700), /full-width.*high-resolution/);
  assert.match(await add("half", 1000), /too small.*full-width[\s\S]*larger original/);
  assert.match(await add("small", 500), /only.*small[\s\S]*larger original/);
});

test("guidance and skills send every photo through add-photo and cover what to tell the content editor", () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const base = read("CLAUDE.base.md");
  const section = /\n## Working with photos\n([\s\S]*?)\n## /.exec(base)?.[1] ?? "";
  for (const part of [/every photo/i, /add-photo/, /right to use/, /\*\*Before/, /\*\*After/, /screenshot/, /larger original/]) assert.match(section, part);
  for (const skill of ["new-page", "new-blog-post"]) assert.match(read(`templates/skills/${skill}/SKILL.md`), /Working with photos/, skill);
  assert.ok(JSON.parse(read("templates/settings.json")).permissions.deny.includes("Edit(/.site-kit/**)"));
});
