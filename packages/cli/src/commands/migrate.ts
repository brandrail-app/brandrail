import { existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { LIBRARY_LABEL, MIGRATE_SKILL_FILE, migrationStatus, resolveConfig } from "@brandrail/engine";
import { uploadReport } from "../api.ts";
import type { Flags } from "../args.ts";
import { NO_KEY, resolveKey } from "../credentials.ts";
import { collectFiles, CONFIG_FILE, findConfig } from "../files.ts";
import { repoInfo } from "../git.ts";
import { log } from "../log.ts";
import { loadConfig } from "../project.ts";

/** What's left on the way to the design system, per file and per library. */
export async function cmdMigrate(cwd: string, positional: string[], flags: Flags): Promise<number> {
  const { config, source } = await loadConfig(cwd, flags);
  const resolved = resolveConfig(config);
  const root = dirname(findConfig(cwd) ?? join(cwd, CONFIG_FILE));
  const files = collectFiles(root, positional.map((p) => relative(root, resolve(cwd, p))), resolved.ignore);
  const s = migrationStatus(files, resolved);
  if (flags.format === "json" || flags.json) {
    process.stdout.write(`${JSON.stringify({ progress: s.progress, filesScanned: s.filesScanned, filesClean: s.filesClean, score: s.report.score, libraries: s.libraries, byRule: s.byRule, files: s.files }, null, 2)}\n`);
  } else {
    const color = flags.color !== false && process.stdout.isTTY !== false && !process.env.NO_COLOR;
    const c = (code: string, t: string) => (color ? `\x1b[${code}m${t}\x1b[0m` : t);
    const bar = (p: number) => `${"█".repeat(Math.round(p / 5))}${"░".repeat(20 - Math.round(p / 5))}`;
    const out: string[] = [];
    out.push(c("2", `Brand Kit: ${source}${config.tokenVersion ? ` v${config.tokenVersion}` : ""}`));
    out.push("");
    out.push(`${c("1", "Design system migration")}  ${bar(s.progress)} ${s.progress}%  (${s.filesClean} of ${s.filesScanned} UI files done · brand score ${s.report.score})`);
    const libs = Object.entries(s.libraries) as Array<[keyof typeof LIBRARY_LABEL, number]>;
    if (libs.length) out.push("", c("1", "Other UI libraries still in use"), ...libs.map(([id, n]) => `  ${LIBRARY_LABEL[id].padEnd(22)} ${String(n).padStart(5)} usages`));
    const top = typeof flags.top === "string" ? Number(flags.top) || 15 : 15;
    if (s.files.length) {
      out.push("", c("1", `Next files (${Math.min(top, s.files.length)} of ${s.files.length} with work left)`));
      for (const f of s.files.slice(0, top)) {
        const what = Object.entries(f.byRule).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(", ");
        out.push(`  ${String(f.findings).padStart(4)}  ${f.path}  ${c("2", what)}`);
      }
      out.push("", `Migrate a batch with your AI tool, e.g. "migrate ${s.files[0]!.path} to the design system"${existsSync(join(root, MIGRATE_SKILL_FILE)) ? " (Claude Code uses the brandrail-migrate skill)" : " — run `npx brandrail connect` first to add the migration skill"}.`);
    } else out.push("", c("32", "✔ Every UI file follows the design system."));
    process.stdout.write(`${out.join("\n")}\n`);
  }
  if (flags.upload) {
    const key = resolveKey();
    if (!key) log(`warning: --upload skipped. ${NO_KEY}`);
    else {
      const repo = repoInfo(root);
      const res = await uploadReport(key, {
        source: process.env.CI ? "ci" : "cli",
        target: { kind: "repo", name: repo.slug.split("/").pop() ?? repo.slug, location: repo.slug },
        ref: repo.branch ?? repo.sha?.slice(0, 7),
        title: `Migration status: ${s.progress}% of UI files done`,
        report: s.report,
      });
      log(`Uploaded → ${res.url ?? res.scanId}`);
    }
  }
  return 0;
}
