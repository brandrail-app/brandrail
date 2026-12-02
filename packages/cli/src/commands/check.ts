import { dirname, join, relative, resolve } from "node:path";
import { check, formatGithubAnnotations, formatMarkdown, formatPretty, resolveConfig } from "@brandrail/engine";
import { uploadReport } from "../api.ts";
import type { Flags } from "../args.ts";
import { NO_KEY, resolveKey } from "../credentials.ts";
import { collectFiles, CONFIG_FILE, findConfig } from "../files.ts";
import { changedLines, repoInfo, stagedLines } from "../git.ts";
import { log } from "../log.ts";
import { loadConfig } from "../project.ts";

export async function cmdCheck(cwd: string, positional: string[], flags: Flags): Promise<number> {
  const { config, source } = await loadConfig(cwd, flags);
  const resolved = resolveConfig(config);
  const root = dirname(typeof flags.config === "string" ? resolve(cwd, flags.config) : findConfig(cwd) ?? join(cwd, CONFIG_FILE));
  const collected = collectFiles(root, positional.map((p) => relative(root, resolve(cwd, p))), resolved.ignore);

  let onlyLines: Map<string, Set<number>> | undefined;
  let files = collected;
  if (flags.staged) {
    // Pre-commit: only the files and lines staged for this commit.
    const staged = stagedLines(root);
    if (!staged) log("warning: couldn't read the staged changes; checking everything");
    else {
      onlyLines = staged;
      files = collected.filter((f) => staged.has(f.path));
      if (!files.length) return 0;
    }
  } else if (flags.changed) {
    const base = typeof flags.changed === "string" ? flags.changed : "origin/main";
    onlyLines = changedLines(root, base) ?? undefined;
    if (!onlyLines) log(`warning: couldn't read git diff against ${base}; checking everything`);
  }

  const report = check(files, resolved, { onlyLines });
  const format = typeof flags.format === "string" ? flags.format : "pretty";
  const threshold = flags["fail-below"] !== undefined ? Number(flags["fail-below"]) : undefined;

  if (format === "json") process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else if (format === "markdown") process.stdout.write(`${formatMarkdown(report, { threshold })}\n`);
  else if (format === "github") process.stdout.write(`${formatGithubAnnotations(report)}\n`);
  else {
    const color = flags.color !== false && process.stdout.isTTY !== false && !process.env.NO_COLOR;
    const kit = `Brand Kit: ${source}${config.tokenVersion ? ` v${config.tokenVersion}` : ""}`;
    log(color ? `\x1b[2m${kit}\x1b[0m` : kit);
    process.stdout.write(`${formatPretty(report, { color })}\n`);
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
        title: flags.changed ? `Changed lines on ${repo.branch ?? "HEAD"}` : `Local check on ${repo.branch ?? "HEAD"}`,
        threshold,
        report,
      });
      log(`Uploaded → ${res.url ?? res.scanId}`);
    }
  }

  if (flags.strict && report.counts.error > 0) {
    log(`\n${report.counts.error} error${report.counts.error === 1 ? "" : "s"} (--strict fails on any error; warnings don't block).`);
    return 1;
  }
  if (threshold !== undefined && report.score < threshold) {
    log(`\nBrand score ${report.score} is below ${threshold}.`);
    return 1;
  }
  return 0;
}
