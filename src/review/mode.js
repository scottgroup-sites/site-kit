const MODES = ["show", "hide", "fail"];

// Local builds show flags; the host's preview builds hide them; its production build uses flags.production.
// Netlify sets NETLIFY and CONTEXT; Cloudflare Pages sets CF_PAGES and CF_PAGES_BRANCH.
export function flagMode(env, config) {
  const override = env.SITE_KIT_FLAGS;
  if (override) {
    if (!MODES.includes(override)) throw new Error(`SITE_KIT_FLAGS must be one of ${MODES.join(", ")}, got "${override}"`);
    return override;
  }
  if (env.NETLIFY === "true") return env.CONTEXT === "production" ? config.flags.production : "hide";
  if (env.CF_PAGES === "1") return env.CF_PAGES_BRANCH === config.productionBranch ? config.flags.production : "hide";
  return "show";
}
