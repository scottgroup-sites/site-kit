// Netlify Forms fail quietly: a form Netlify can't file, or a spam trap that isn't there, loses submissions
// without an error. This checks the built HTML Netlify reads when it deploys. Forms without
// data-netlify (or the bare netlify attribute) are left alone.
import { existsSync } from "node:fs";

export const id = "netlify-forms";
export const browser = false;

const FIELDS = "input[name], select[name], textarea[name]";

// Netlify serves /thanks from thanks.html or thanks/index.html, as well as /thanks/.
function pageExists(fileForUrl, action) {
  const path = action.split("#")[0].split("?")[0];
  const tries = path.endsWith("/") || /\.html?$/.test(path) ? [path] : [path, `${path}/`, `${path}.html`];
  return tries.some((p) => existsSync(fileForUrl(p)));
}

export async function run({ pages, loadPage, fileForUrl }) {
  const problems = [];
  const seen = new Map(); // form name -> { page, fields }
  for (const page of pages) {
    const doc = loadPage(page);
    for (const form of doc.querySelectorAll("form[data-netlify], form[netlify]")) {
      if (form.getAttribute("data-netlify") === "false") continue;
      const name = form.getAttribute("name")?.trim();
      const label = name ? `The "${name}" form` : "A Netlify form";
      if (!name) {
        problems.push({ page, message: `${label} has no name. Netlify files submissions by the form's name, so give it one and never change it.` });
      }

      const formName = form.querySelector('input[name="form-name"]');
      if (formName && name && formName.getAttribute("value") !== name) {
        problems.push({ page, message: `${label} has a form-name of "${formName.getAttribute("value") ?? ""}". It must match the form's name, or Netlify files submissions under the wrong form.` });
      }

      const honeypot = form.getAttribute("netlify-honeypot");
      if (honeypot && ![...form.querySelectorAll("[name]")].some((f) => f.getAttribute("name") === honeypot)) {
        problems.push({ page, message: `${label} names "${honeypot}" as its spam trap, but has no field called "${honeypot}". Add the hidden field, or spam gets through.` });
      }

      const action = form.getAttribute("action");
      if (action && !action.startsWith("/")) {
        problems.push({ page, message: `${label} sends to "${action}". A Netlify form's action must be a page on this site starting with "/", such as "/thank-you/".` });
      } else if (action && action !== "/" && !pageExists(fileForUrl, action)) {
        problems.push({ page, message: `${label} sends visitors to ${action} after they submit, but there's no page at ${action}.` });
      }

      if (!name) continue;
      const fields = [...new Set([...form.querySelectorAll(FIELDS)].map((f) => f.getAttribute("name")))].sort();
      const first = seen.get(name);
      if (!first) {
        seen.set(name, { page, fields });
      } else if (first.fields.join() !== fields.join()) {
        const missing = first.fields.filter((f) => !fields.includes(f));
        const extra = fields.filter((f) => !first.fields.includes(f));
        const diff = [extra.length && `adds ${extra.join(", ")}`, missing.length && `leaves out ${missing.join(", ")}`].filter(Boolean).join(" and ");
        problems.push({ page, message: `${label} here ${diff}, compared with the "${name}" form on ${first.page}. Forms that share a name must have the same fields, or Netlify drops the fields it doesn't expect.` });
      }
    }
  }
  return problems;
}
