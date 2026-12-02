import { writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { FRAMEWORK_LABEL, formatHandoverHtml, migrationStatus, resolveConfig } from "@brandrail/engine";
import type { Flags } from "../args.ts";
import { collectFiles, CONFIG_FILE, findConfig } from "../files.ts";
import { repoInfo } from "../git.ts";
import { log } from "../log.ts";
import { loadConfig } from "../project.ts";

/** A shareable HTML handover report (paths and counts only, no code). */
export async function cmdReport(cwd: string, flags: Flags): Promise<number> {
  const { config } = await loadConfig(cwd, flags);
  const resolved = resolveConfig(config);
  const root = dirname(findConfig(cwd) ?? join(cwd, CONFIG_FILE));
  const s = migrationStatus(collectFiles(root, [], resolved.ignore), resolved);
  const repo = repoInfo(root);
  const out = resolve(cwd, typeof flags.out === "string" ? flags.out : "brandrail-report.html");
  writeFileSync(
    out,
    formatHandoverHtml(s, {
      project: repo.slug,
      org: config.org,
      branch: repo.branch,
      commit: repo.sha,
      kitVersion: config.tokenVersion,
      framework: config.framework ? FRAMEWORK_LABEL[config.framework] : undefined,
    }),
  );
  log(`✔ wrote ${relative(cwd, out)}: ${s.progress}% of UI files on the design system, brand score ${s.report.score}. Open it in a browser, or print it to PDF.`);
  return 0;
}
