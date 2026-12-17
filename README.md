# site-kit

Checks, content-review flags and Claude Code rules for Eleventy marketing sites. One kit keeps every
site to the same standard for accessibility, performance and honest content, and makes a site that
hasn't been touched for months quick to pick up again.

## Install

In an Eleventy 3 site, with npm 10:

```bash
npx -y -p npm@10.9.9 npm install --save-dev github:scottgroup-sites/site-kit#v1.2.0
```

Add `"test": "site-kit test"` to the site's `package.json` scripts.

## Configure

Create `site-kit.config.js` (every setting is validated; anything loosened needs a `reason`):

```js
export default {
  site: { url: "https://www.example.com" },
  productionBranch: "main",
  previewPort: 8080,
  claude: { care: false },
  flags: { production: "fail" }, // "fail" before launch, "hide" once live
  footer: { text: ["(555) 010-0100"], links: ["/accessibility/", "/privacy/"] },
  fonts: [],
  allowedHosts: [{ host: "www.google.com", types: ["iframe"], reason: "Map on the contact page" }],
  sitemap: { exclude: ["/thank-you/"] },
};
```

Other settings (`budgets`, `htmlValidate`, `exceptions`) are documented in the design spec. Loosening a budget prints a warning; `htmlValidate` changes and `exceptions` each need a written `reason`.

Add the plugin to `eleventy.config.js`:

```js
import siteKit from "site-kit/eleventy";
import kitConfig from "./site-kit.config.js";

export default function (eleventyConfig) {
  eleventyConfig.addPlugin(siteKit, { config: kitConfig, titleSuffix: " — Example", placeholders: [] });
}
```

Then run `npx --no site-kit sync` and commit the files it creates.

### Photos

The plugin serves every local photo at the size the visitor's screen needs. Pages keep a plain
`<img src="/assets/img/porch.jpg" width="1600" height="1056" alt="…">`; the build turns it into a
`<picture>` with AVIF and WebP versions from 480 to 2880px wide and the original format as the fallback, using `@11ty/eleventy-img`. The browser picks the smallest file that is sharp on the
screen, so a phone downloads a fraction of the desktop photo.

File size is the limit, not width. At the same file size, a photo with a pixel for every pixel of the
screen at low quality looks better than a narrower photo at high quality, so:

- Versions go up to 2880px (a dense laptop's full screen), or the photo's own width if that's smaller.
  Nothing is enlarged. PNG files stop at 1600px; use JPEG for photos.
- Each version's quality starts lower the wider it is, then drops until the file fits the `photoFile`
  budget (150 KB). It stops at a floor (AVIF 30, WebP 45, JPEG 40), so a very detailed photo can be
  larger, but never over the `imageFile` budget (300 KB).
- `src/` keeps a clean original, because compressing an already compressed photo wastes quality.
  `add-photo` saves it at up to 2880px and JPEG quality 92, often 1 MB or more. Visitors never download
  it: if it's over the `imageFile` budget, the built site has a limited copy at the same address.
- Every photo has to come in through `add-photo`, which marks the file it saves and prints what to tell
  the content editor. The `photos` check fails on a JPEG, WebP or AVIF in `src/` without the mark, unless
  it's see-through (a logo). `sync` records the committed photos a site already has in `.site-kit/photos.json`, once,
  and those are excused until the file itself changes. Commit that file.
- The same check fails on any published image that still says where it was taken or which camera took it,
  and on a photo shown at more than 1.5 times its real size. For a photo the site already had, the size
  problem is only a warning. It measures `<img>` photos at 1440px and 375px wide, not CSS backgrounds.
- A photo added before 1.3.0 was saved at up to 1600px and compressed. Add it again from the camera
  original to make it sharper; nothing can restore the detail from the saved file.

Other details:

- Photos get `sizes="100vw"` unless the page sets `sizes` itself. On a phone, photos are close to the
  screen's width, so that picks the right file; on a desktop it picks the larger versions. Avoid
  `sizes="auto"` on a photo whose box takes its width from the photo: browsers lay it out at 300px
  wide until it loads.
- Add these two rules to the site stylesheet, so a photo lays out exactly as a lone `<img>` did:

  ```css
  picture { display: contents; }
  picture > source { display: none; }
  ```

  The first removes the `<picture>` box (otherwise the inline `<picture>` adds a line's height around
  the photo). The second is needed because of the first: without a box of its own, the `<picture>`
  hands its `<source>` elements to the photo's parent, and in a flex or grid parent each one counts as
  an item and takes a `gap`. Browsers don't hide `<source>` by themselves. A flex link holding two
  logos grows by four gaps and can wrap the menu; a two-column photo grid gets empty cells. The
  `performance` check reports a site that uses `<picture>` without either rule.
- SVG and GIF files, external and `data:` images, images inside a `<picture>` written by hand and any
  `<img eleventy:ignore>` are left as written.
- Generated files are cached in `node_modules/.cache/site-kit/images`, which Netlify
  keeps between builds, so only new or changed photos are encoded. The first build of a site with
  many photos takes longer. Only the files the built pages use go into `/assets/img/sized/`.
- Site styles and tests should expect the `<picture>`: style `img` (or `picture img`) rather than
  `> img`, and look for `/assets/img/sized/<name>-` instead of the original path.
- The `performance` check counts page weight as a phone downloads it (the version for a 390px screen
  at 3x) and reports any photo wider than 800px that has no smaller versions.

Pass `responsiveImages: false` to the plugin to turn this off.

The plugin removes comments from built stylesheets, so comments that explain the design don't count
against the CSS budget (`/*! … */` licence comments stay). Pass `stripCssComments: false` to keep them.

## Moving an existing site onto site-kit

`site-kit init` records an existing static site (its URLs, outside services, forms, inline styles and
images) and scaffolds Eleventy and site-kit around it; `migrate compare` lists old text the new pages
are missing, and the `urls` check fails until every old URL has a page or a redirect. The whole process is
in [MIGRATING.md](MIGRATING.md).

## Commands

| Command | What it does |
|---|---|
| `npx --no site-kit test [--json]` | Build the site and check every page |
| `npx --no site-kit review` | Write `CONTENT-REVIEW.md` from the content flags |
| `npx --no site-kit add-photo "<file>" <name>` | Save a clean original of a photo without its location and camera details; print its `<img>` tag and what to tell the content editor (the build makes the files visitors download) |
| `npx --no site-kit sync [--check]` | Update the files site-kit manages in the repo |
| `npx --no site-kit doctor` | Report the site's status; run it first when returning to a site |
| `npx --no site-kit tasks` | List the open setup tasks: steps outside the repo for the developer or content editor |
| `site-kit init [--url …] [--care] [--port n] [--name …]` | Record an existing static site and scaffold Eleventy and site-kit (see MIGRATING.md) |
| `npx --no site-kit migrate scan [--from dir]` | Write `MIGRATION.md` and `migration/old-urls.txt` from the old pages |
| `npx --no site-kit migrate compare [--from dir]` | List old text missing from the new pages |

## Checks

`a11y`, `html`, `links`, `structure`, `consistency`, `performance`, `photos` (see "Photos"), `hosts`, `csp`, `readability`,
`sitemap`, `sensitive-fields`, `netlify-forms` (forms with `data-netlify`: each has a name, a matching
`form-name`, the field its `netlify-honeypot` names and a thank-you `action` that exists, and forms that
share a name have the same fields), and `urls` (only with `migration.oldUrls` set: every old URL still has a
page, a file or a redirect). See the design spec in `docs/superpowers/specs/` for what each enforces.
Site-specific tests in the site's `tests/` folder run too, with helpers from `site-kit`:
`builtPages`, `loadPage`, `fileForUrl`, `serveSite`, `launchBrowser`, `buildSite`.

## Content flags

`{% flag "CONFIRM", "What needs checking" %}text{% endflag %}` and `{% photo "description", "4/3" %}`.
Flags show locally. On Netlify they are hidden on preview deployments and, on the production deploy, either hidden or fail the build (`flags.production`). Everywhere else (including CI) they show unless `SITE_KIT_FLAGS` is set to `show`, `hide` or `fail`.

## Branch protection

In each site repo, once `npx --no site-kit sync` has created `.github/workflows/site-kit.yml` and a pull request has run it, require its checks (this kit's own CI checks are named `test (…)`):

```bash
gh api -X PUT repos/OWNER/REPO/branches/main/protection --input - <<'JSON'
{ "required_status_checks": { "strict": false, "contexts": ["site-kit (ubuntu-latest)", "site-kit (windows-latest)", "netlify/PROJECT/deploy-preview"] },
  "enforce_admins": false,
  "required_pull_request_reviews": { "required_approving_review_count": 1 },
  "restrictions": null }
JSON
```

The third check is Netlify's preview deploy. Its name carries the Netlify project's name; copy it from a pull request's checks list.

Branch protection is the real safeguard for the production branch: the deny rules in Claude's settings only guide Claude, while GitHub enforces this for everyone.

## Setup tasks

Steps a person has to do outside the repository for each site: GitHub branch protection, and for a site
with Netlify forms, turning on form detection, a test submission per form, email notifications, and
the client confirming Netlify's email. They're defined in `src/setup/tasks.js`, each with the condition
that makes it apply (read from the site's `src/`).

`sync` (and so `init`) records each task that applies in the site's `SITE.md` under "Setup tasks", as
`- [ ] Developer: … <!-- site-kit:id -->`. A person ticks it when it's done; sync never removes or
unticks one, and `sync --check` (CI) fails while an applicable task isn't recorded.

Claude hears about open tasks from a SessionStart hook (`site-kit tasks --hook`), from `doctor`, and
from the Stop hook when a change adds one; `CLAUDE.base.md` tells it to pass them on to the right person.
To add a task, add it to `TASKS` with a stable id, and note it in the CHANGELOG.

## Upgrading a site

On a branch: change the tag in `package.json`, `npm install` with npm 10, `npx --no site-kit sync`, fix
what the checks find, and merge once CI passes. Read the CHANGELOG first.

## Contributing

This repository is public, and everything in it can be searched on GitHub and by search engines.
Never add names of people, clients or businesses, real domains, phone numbers, keys or IDs. Examples
use `example.com` and `(555) 01xx` numbers. Guidance describes roles, not individuals.

### No client names anywhere on GitHub

The rule covers every place GitHub shows or searches, not only the files:

- files, including the changelog, tests, fixtures and code comments;
- commit messages and branch and tag names;
- pull request and issue titles, descriptions, comments and reviews;
- release notes, screenshots and attached files (a screenshot of a client's site names the client);
- links to a site's repository or pull request (`owner/site-name#12` names the site).

Write "one site", "a care site" or "a site moving onto site-kit" instead, and give figures without
saying whose they are. Details that identify a site belong in that site's own private repository.

Check before pushing, and again before opening a pull request: a commit message can't be reworded
after it's merged without rewriting history, and a tag can't be moved without breaking the sites
pinned to it. A pull request description or comment that names a client can be edited; do it as soon as
it's noticed.
