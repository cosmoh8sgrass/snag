// Cloudflare Pages runs a Worker found at _worker.js beside the site's files. This turns the
// Vite build (site in dist/client, Worker in dist/snag) into that shape, and carries the
// Worker's settings from wrangler.jsonc over as the Pages project's settings.
import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const PROJECT = "getsnag";

const worker = JSON.parse(readFileSync("dist/snag/wrangler.json", "utf8"));
copyFileSync("dist/snag/index.js", "dist/client/_worker.js");
// Pages would publish this Workers-only file as a page.
rmSync("dist/client/.assetsignore", { force: true });
// The build leaves a pointer for `wrangler deploy` here, and Wrangler refuses a Pages deploy
// from below a folder that holds one.
rmSync(".wrangler/deploy/config.json", { force: true });

// Only the API needs the Worker; every other path is a plain file, served without one.
writeFileSync("dist/client/_routes.json", JSON.stringify({ version: 1, include: ["/api/*"], exclude: [] }));

writeFileSync(
  "dist/wrangler.json",
  JSON.stringify(
    {
      name: PROJECT,
      pages_build_output_dir: "client",
      compatibility_date: worker.compatibility_date,
      compatibility_flags: worker.compatibility_flags,
      vars: worker.vars,
      kv_namespaces: worker.kv_namespaces,
    },
    null,
    2,
  ),
);
