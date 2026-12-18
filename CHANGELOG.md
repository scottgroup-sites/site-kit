# Changelog

## 1.3.1 (2026-12-18)

- Fix: the CSS budget counts only the site's own stylesheets. It used to add site-kit's review stylesheet
  (`/assets/site-kit/review.css`, about 2 KB), which a site can't trim and which only pages that still show a
  flag or a photo box link. A site whose own CSS was within 2 KB of its `cssTotal` budget could fail the
  `performance` check for CSS no visitor downloads.
- The review stylesheet is copied into the build only when a page links it. A build with flags hidden and no
  photo boxes no longer publishes the file.

## 1.3.0 (2026-12-17)

- Photos are limited by file size instead of width. The build makes versions up to 2880px wide (it
  stopped at 1600px) and lowers each one's quality until it fits the new `photoFile` budget, 150 KB by
  default. At the same file size, more pixels at lower quality look sharper than fewer at high quality,
  most of all on dense screens.
- `add-photo` saves a clean original (up to 2880px, JPEG quality 92) instead of a 1600px compressed
  copy, so photos are compressed once, not twice. Originals over the `imageFile` budget are never
  published: the built site has a limited copy at the same address.
- New `photos` check: every new photo has to be added with `add-photo`, which now marks the files it
  saves. It also fails on published images that still hold a location or camera details, and on photos
  shown at more than 1.5 times their real size (a warning for photos the site already had).
- `add-photo` prints what to tell the content editor: where the photo is large enough to look sharp, when
  to ask for a larger original, and the rights and consent to confirm. `CLAUDE.base.md` has a new section,
  "Working with photos", and the page and blog post skills point to it.
- Fix: a photo whose own width falls between two steps (1500px, say) gets a version at that width. It
  used to drop to the step below. Widths less than 20% above a step still do.
- Pages with many photos gain a little HTML from the extra widths, so a page close to the 60 KB
  `htmlPerPage` budget may need trimming.
- After upgrading, run `site-kit sync` and commit the result, before adding any photos. It records the
  photos the site already has in `.site-kit/photos.json`, so they pass, and protects that file. The first build
  encodes every photo again and takes longer. Photos already in a site were saved small; add them again
  from the camera originals to make them sharper. Site tests that list the 480–1600px widths need
  updating.

## 1.2.0 (2026-12-15)

- Netlify is the only host site-kit knows. `flagMode` no longer reads another host's build variables: a
  build anywhere but Netlify shows flags unless `SITE_KIT_FLAGS` says otherwise, and shared links,
  guidance and messages describe Netlify only. Sites on Netlify build the same as before. After
  upgrading, run `site-kit sync`: `/send-for-review` has new wording.

## 1.1.1 (2026-12-09)

- Fix: photos in a flex or grid parent no longer shift the layout. `picture { display: contents; }`,
  which the `performance` check asks for, makes the `<source>` elements inside each `<picture>` count
  as items of the photo's parent, so each took a `gap`: a flex link holding two logos grew by four
  gaps and wrapped the menu, and a two-column photo grid got empty cells. The check now also asks for
  `picture > source { display: none; }` and explains why; the starter stylesheet, README,
  `CLAUDE.base.md` and `MIGRATING.md` have it. After upgrading, add the rule next to the `picture`
  rule in the site stylesheet (the check fails until it's there) and run `site-kit sync`.
- Guidance: no client names anywhere on GitHub. The rule that this public repository never names a
  client now spells out that it covers commit messages, branch names, pull request and issue text,
  release notes, screenshots and links to a site's repository, as well as files (README,
  "Contributing"; a `CLAUDE.md` and a pull request template for work on the kit; `CLAUDE.base.md` for
  anything a site's session writes here).

## 1.1.0 (2026-12-08)

- New: moving an existing static site onto site-kit. `site-kit init` records the old site and scaffolds
  Eleventy and site-kit; `migrate scan` writes `MIGRATION.md` (outside services, fonts, forms, inline
  styles, images, page structure) and `migration/old-urls.txt`; `migrate compare` lists old text missing
  from the new pages. See `MIGRATING.md`.
- New `urls` check, on when `migration.oldUrls` is set: every old URL needs a page, a file or a
  `_redirects` rule.
- A flag that wraps a block element (a list, `<div>`, paragraph…) stops the build with an explanation,
  instead of failing the html check later with `element-permitted-content`.
- Built stylesheets lose their comments (licence comments stay; `stripCssComments: false` keeps them).
  If a site strips comments in its own `eleventy.after` hook, that hook can go.
- Readability messages give rem as well as px when the root size isn't 16px.
- `doctor` reports uncommitted `.claude/settings.json` changes as a temporary unlock that must not be
  committed; `/send-for-review` leaves that file out of commits.
- Guidance: flags are inline, the 16px minimum includes small labels, `site-kit test` builds into a
  temporary folder, and site tests guard settled decisions.
- Netlify hosting: flags hide on Netlify preview deploys and follow `flags.production` on the production
  deploy. `/send-for-review` shares Netlify's Deploy Preview link.
- New `netlify-forms` check for forms with `data-netlify`: every form has a name, a hidden `form-name`
  that matches it, the field its `netlify-honeypot` names, and an `action` that is an existing page on
  the site; forms that share a name (one form on several pages) have the same fields. Netlify loses
  submissions quietly when any of these is wrong. Sites without Netlify forms are unaffected.
- New: setup tasks, the steps a person has to do outside the repository for each site. `sync` and
  `init` record the ones that apply in `SITE.md` ("Setup tasks", tick boxes marked Developer or Content
  editor): branch protection on every site, and for sites with Netlify forms, form detection, a test
  submission, email notifications and the client's confirmation. Claude is told about open ones when a
  session starts (a new SessionStart hook), by `doctor` and the new `tasks` command, and by the Stop hook
  when a change adds one. After upgrading, `sync` adds the section; tick what's already done.
- New: photos are served at the size each screen needs. The build turns every local `<img>` photo into a
  `<picture>` with AVIF and WebP at 480–1600px and the original format as the fallback
  (`@11ty/eleventy-img`), so phones stop downloading desktop-sized photos: on one site the photos
  on six main pages drop from 2.5 MB to under 1 MB on a phone (Home: 861 KB to 357 KB). Pages don't
  change; the site stylesheet needs `picture { display: contents; }`, which the `performance` check asks
  for. Generated files are cached in `node_modules/.cache` between builds. The `performance` check
  counts page weight as a phone downloads it and reports wide photos with no smaller versions. Site CSS
  or tests that expect a photo to be a direct `> img`, or look for its original path in the built page,
  need updating (see README, "Photos"). Photos get `sizes="100vw"` unless the page sets `sizes`.
  `responsiveImages: false` turns it off.
- After upgrading, run `npx --no site-kit sync` to update the managed files.

## 1.0.1

- Flag notes are tooltips: flagged text flows normally, and the note appears on hover, keyboard focus or tap (local previews only; hidden builds are unchanged).
- The review stylesheet is linked only on pages with flags or photo placeholders.
- `/send-for-review` shares the real preview link from the pull request, never a hosting-dashboard link.
- Guidance: confirm photo rights before adding photos; packages are installed with npm 10.
- `doctor` reads "today" / "1 day ago"; the Stop hook asks for a developer when checks can't run; all Eleventy config filenames are protected; config validation no longer modifies the object passed in.
- Flags are keyboard tab stops in local previews, so the notes can be read without a mouse.
- If your site styled `.site-kit-flag__note` as an inline chip, check those overrides: the note is now positioned absolutely, and fixed to the bottom of the screen on phones and touch screens.
- `doctor` warns about decisions dated in the future.
- After upgrading, run `npx --no site-kit sync` to update the managed files.

## 1.0.0

First release: Eleventy plugin (content flags, photo placeholders, review file, launch guard), the
`site-kit` CLI (`test`, `review`, `add-photo`, `sync`, `doctor`, `hook`), eleven checks, Claude Code
guidance and skills, and a CI workflow for Ubuntu and Windows.
