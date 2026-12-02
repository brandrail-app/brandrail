import { formatMarkdown, formatPretty } from "@brandrail/engine";
import { uploadReport } from "../api.ts";
import type { Flags } from "../args.ts";
import { NO_KEY, resolveKey } from "../credentials.ts";
import { log } from "../log.ts";
import { loadConfig } from "../project.ts";
import { scanPages } from "../scan.ts";

export async function cmdScan(cwd: string, positional: string[], flags: Flags): Promise<number> {
  const url = positional[0];
  if (!url) throw new Error("Usage: brandrail scan <url> [--pages 3] [--storage-state auth.json] [--upload]");
  const { config, source } = await loadConfig(cwd, flags);
  const num = (k: string, d: number, max: number) => (typeof flags[k] === "string" ? Math.min(Math.max(Number(flags[k]) || d, 0), max) : d);
  log(`Scanning ${url} …`);
  const { report, pages } = await scanPages(
    cwd,
    url,
    config,
    {
      pages: Math.max(1, num("pages", 1, 20)),
      storageState: typeof flags["storage-state"] === "string" ? flags["storage-state"] : undefined,
      waitMs: num("wait", 0, 30_000),
      width: num("width", 1280, 3840) || 1280,
    },
    log,
  );
  const format = typeof flags.format === "string" ? flags.format : "pretty";
  const threshold = flags["fail-below"] !== undefined ? Number(flags["fail-below"]) : undefined;
  if (format === "json") process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else if (format === "markdown") process.stdout.write(`${formatMarkdown(report, { threshold })}\n`);
  else {
    const color = flags.color !== false && process.stdout.isTTY !== false && !process.env.NO_COLOR;
    log(color ? `\x1b[2mBrand Kit: ${source}\x1b[0m` : `Brand Kit: ${source}`);
    process.stdout.write(`${formatPretty(report, { color }).replace(/:0:0\b/g, "")}\n`);
  }
  if (flags.upload) {
    const key = resolveKey();
    if (!key) log(`warning: --upload skipped. ${NO_KEY}`);
    else {
      const first = new URL(pages[0]!.url);
      const res = await uploadReport(key, {
        source: process.env.CI ? "ci" : "cli",
        target: { kind: "url", name: first.host, location: `${first.origin}${first.pathname === "/" ? "" : first.pathname}` },
        ref: first.toString(),
        title: pages.length > 1 ? `${first.host} · ${pages.length} pages` : `${first.host}${first.pathname === "/" ? "" : first.pathname}`,
        threshold,
        report,
      });
      log(`Uploaded → ${res.url ?? res.scanId}`);
    }
  }
  if (threshold !== undefined && report.score < threshold) {
    log(`\nBrand score ${report.score} is below ${threshold}.`);
    return 1;
  }
  return 0;
}
