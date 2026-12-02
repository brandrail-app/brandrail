import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { EXPORT_FORMATS, exportTokens, isExportFormat, type BrandrailConfig } from "@brandrail/engine";
import { fetchBrandKit } from "../api.ts";
import type { Flags } from "../args.ts";
import { NO_KEY, resolveKey } from "../credentials.ts";
import { findConfig, readConfig } from "../files.ts";
import { log } from "../log.ts";
import { loadConfig } from "../project.ts";

export async function cmdExport(cwd: string, positional: string[], flags: Flags): Promise<number> {
  if (!positional.length) {
    process.stdout.write(`Formats:\n${EXPORT_FORMATS.map((f) => `  ${f.id.padEnd(14)} ${f.label}: ${f.description}`).join("\n")}\n\nUsage: brandrail export <format…> [--out <folder>] [--from-api]\n`);
    return 0;
  }
  const bad = positional.filter((f) => !isExportFormat(f));
  if (bad.length) throw new Error(`Unknown format: ${bad.join(", ")}. Use one of: ${EXPORT_FORMATS.map((f) => f.id).join(", ")}.`);
  let config: BrandrailConfig;
  let org: string | undefined;
  if (flags["from-api"]) {
    const key = resolveKey();
    if (!key) throw new Error(`--from-api: ${NO_KEY}`);
    const local = findConfig(cwd);
    const res = await fetchBrandKit(key, local ? readConfig(local).brandKitVersion : undefined);
    config = res.config;
    org = res.org;
  } else {
    ({ config } = await loadConfig(cwd, flags));
    org = config.org;
  }
  const base = resolve(cwd, typeof flags.out === "string" ? flags.out : ".");
  for (const format of new Set(positional)) {
    const r = exportTokens(config.tokens, format as Parameters<typeof exportTokens>[1], { org, version: config.tokenVersion });
    const dir = positional.length > 1 ? join(base, format) : base;
    for (const f of r.files) {
      const p = join(dir, f.path);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, f.content);
    }
    log(`✔ ${EXPORT_FORMATS.find((x) => x.id === format)!.label}: ${r.files.map((f) => relative(cwd, join(dir, f.path))).join(", ")}`);
    for (const u of r.usage) log(`  · ${u}`);
  }
  return 0;
}
