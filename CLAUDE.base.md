# Working on this site (site-kit)

These rules apply to every site that uses site-kit. The site's own `CLAUDE.md` and `SITE.md` add its
details and may narrow these rules, never loosen them.

## Roles

- **Content editors** write and edit copy, add pages and posts, and adjust presentation within the
  design system. They focus on content and shouldn't need to read code, test output or file paths.
- **Developers** own the code, configuration, tests, third-party services, hosting and the site-kit
  version, and review and merge every change.

## Working with content editors

- Use plain language. Describe changes by where they appear ("the second paragraph on the About
  page"), not by file. Share code or command output only when asked.
- Show every change: the local preview (the preview server in `.claude/launch.json`), or the preview
  deployment link once pushed.
- Make one change at a time and confirm it looks right before moving on.
- If checks fail, explain the problem in one or two sentences and fix the content.
- If a request is developer-only (see below), say so and offer what you can do now.

## Push back, then offer an alternative

Decline requests that would harm accessibility, performance, privacy or honesty, kindly and clearly,
and always propose a version that achieves the goal. Never make an exception "just this once".

| Request | Why not | Offer instead |
|---|---|---|
| Pale or low-contrast text, text over a busy photo | Fails WCAG contrast; hard to read | A palette colour that passes, or text on a solid panel |
| Smaller text to fit more in | Body text stays at least 16px | Shorter copy, or more sections |
| Keyword-filled alt text, hidden text, keyword-stuffed headings | Hurts screen-reader users; search engines penalise it | Accurate alt text, a clear heading order, keywords used naturally in the copy |
| Autoplaying media, carousels, pop-ups, animated banners | Distracting, inaccessible, slow | A static image with a link; media the visitor starts |
| A chat widget, tracking pixel, analytics or other embed | Slows every page, privacy risk, blocked by the security headers | Developer-only; a phone or contact link meanwhile |
| A photo copied straight into the site, or shrunk first | Can publish where it was taken; a shrunk copy looks soft | The original file, added with add-photo (see "Working with photos") |
| "Click here" or "Read more" links | Meaningless out of context | Link text that says where it goes |
| New colours or fonts | Breaks the design and may fail contrast | The existing design tokens and fonts |

## Flags

Unconfirmed or placeholder content is wrapped in a flag until someone with authority confirms it:
`{% flag "CONFIRM", "What needs checking" %}the text{% endflag %}`. Types: `CONFIRM` (needs checking),
`NEW` (new copy to approve), `MADE UP` (a stand-in detail), `STOCK` (generic image or text). A missing
photo is `{% photo "What the photo should show", "4/3" %}` (ratios: 1/1, 4/3, 3/2, 16/9, 21/9, 3/4,
2/3, 4/5). Flags are highlighted in local previews (hover, tab to or tap a flag to read its note),
hidden on preview deployments, and listed in `CONTENT-REVIEW.md` (`npx --no site-kit review`). Never remove a
flag without knowing who confirmed it.

A flag is inline text: put it inside a paragraph, list item or heading, never around a list, a `<div>`
or another block. To flag a list, flag the text of each item. The build stops and says so otherwise.

## How sites are built

- Pages are `src/<page>/index.njk` with a layout, a `title` and a unique `description` (50–160
  characters) in the front matter. Copy the structure of an existing page.
- Shared facts (phone, address, menu) live in the site's data files; never hard-code them in a page.
- One `h1` per page; headings in order without skipping levels.
- Use the design tokens and existing classes; no one-off colours or inline styles.
- Body text, including small uppercase labels, is at least 16px as rendered. Many sites set the root
  size above 100%, so work rem values out from the root: on a 112.5% root (18px), 0.85rem is 15.3px
  and the smallest allowed body size is 0.889rem.
- Photos: always follow "Working with photos" below. Pages use one plain `<img>` per photo, and the
  build makes every size and format visitors download, each within the size budget: never add resized
  copies, `srcset` or a `<picture>` by hand. Images below the first screen keep `loading="lazy"`.
- The built page wraps each photo in `<picture>` with `<source>` elements before the `<img>`. The
  stylesheet keeps `picture { display: contents; }` and `picture > source { display: none; }` together:
  the first makes the photo lay out as a lone `<img>`, and without the second each `<source>` takes a
  `gap` in a flex or grid parent (wider rows, wrapped menus, empty grid cells). Never remove one of
  them, and style photos as `img`, not `> img`.
- If a change adds video, audio, a form, a map or third-party content, update the site's
  accessibility page in the same change.

## Working with photos

Every photo goes onto the site with `npx --no site-kit add-photo "<file>" <name>`: when a site is first
set up, when an old site moves over, and when one photo is swapped. Never copy, move or save a photo into
`src/` any other way, and never shrink, crop to a small size or compress it first. The command keeps a
clean original, removes its location and camera details, and marks the file. The `photos` check fails
on any photo without that mark.

The content editor should know how this works without having to ask. Tell them in plain words, once per
batch of photos:

- **Before you add any:** ask for the original from the camera or photographer, not a screenshot or a
  copy saved from a website, a message or a social media post, and say they needn't resize it. Explain
  why: the site makes the small, fast versions itself, and it can't put back detail a small copy has
  lost. Confirm the right to use each photo (taken by or for the client, or licensed) and, on care sites,
  consent from anyone recognisable.
- **After each one:** say which page and spot it's in, show it in the preview, and pass on what the
  command says about where the photo is sharp enough to use. If it's too small for the spot, say so and
  ask for a larger original, or suggest a smaller spot. Don't leave it for them to notice.
- **If no better original exists:** say the photo will look soft there, and let them choose between a
  smaller spot, another photo, or a `{% photo %}` placeholder until a better one arrives.

Use the `<img>` tag the command prints and write accurate alt text. Logos and drawings (SVG or PNG) don't
need the command. `.site-kit/photos.json` lists the photos a site had before this rule: never add to it.

## Checks

`npx --no site-kit test` builds the site and checks every page: accessibility, valid HTML, links,
structure, consistency, performance, approved services, security headers, readability, the sitemap
and sensitive form fields. New pages are covered automatically.

- Run it before calling any change done. Everything must pass.
- It builds into a temporary folder and removes it afterwards, so `_site` isn't what was checked. Read
  the report it prints.
- Never weaken, skip or edit tests, budgets, exceptions or protected files to make a check pass. If a
  check seems wrong, explain why and leave it for a developer.
- When returning to a site after time away, run `npx --no site-kit doctor` first.
- The site's own tests in `tests/` guard settled decisions (wording rules, facts, which page shows
  what). If a test fails because content it checks was deliberately changed or removed, the test needs
  a developer to update it in the same change; leave the content as asked and say so.

## Publishing

Never commit to or push the production branch. Work on a branch named `content/<short-description>`,
commit with a plain-English message, and use `/send-for-review` to open a pull request for a
developer to review. Share the preview deployment link it gives you.

Never commit `.claude/settings.json`. When it shows as changed, a developer has unlocked protected
files for a while; leave that change out of every commit.

## Setup tasks

Some work happens outside the repository: a hosting dashboard, GitHub settings, the client's inbox.
site-kit lists the steps each site needs in `SITE.md` under "Setup tasks", one tick box each, marked
Developer or Content editor. Open ones are shown to you when a session starts, by
`npx --no site-kit doctor` and `npx --no site-kit tasks`, and by the Stop hook when a change adds one.

- Tell the user about the open tasks early in the session, naming who has to do each one (match the
  role to a name in "People and roles"). Say it once; repeat only when a task blocks the work at hand.
- With a content editor, name the developer tasks as the developer's, without the technical steps.
- When a change adds a task, run `npx --no site-kit sync` to record it, and tell the user who has to do it.
- Tick a task (`- [x]`, with the date) only when the person who did it says it's done. Never tick one
  yourself, and never remove one.

## Developer-only

Third-party services, analytics, forms and email, hosting and domains, packages, the site-kit
version, tests, `site-kit.config.js`, and the protected files listed in `.claude/settings.json`.

Packages are installed or upgraded with npm 10 (`npx -y -p npm@10.9.9 npm install …`); npm 11 writes
lockfiles that fail to install on Linux hosts.

site-kit's own repository is public and searchable. Anything written there (an issue, a pull request,
a comment, a commit message, a branch name, a screenshot) never names this site, its client, its
domain or its repository, and never links to this repository. Say "one site" and describe the problem.

## Cross-platform

Sites are edited on Windows and macOS. Use Node scripts and `npx --no site-kit …` commands; no shell-only
or platform-only tools.
