import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import {
  diffTokens,
  importTokenFiles,
  auditBrandKit,
  type TokenFile,
  mergeTokens,
  starterConfig,
  type BrandrailConfig,
} from "@brandrail/engine";
import type { Flags } from "../args.ts";
import { CONFIG_FILE, findConfig, readConfig } from "../files.ts";
import { log } from "../log.ts";

/** JSON files, folders of them, or a ZIP (Figma's "Export modes" gives one JSON per mode). */
function readTokenInputs(cwd: string, inputs: string[]): TokenFile[] {
  const files: TokenFile[] = [];
  const add = (name: string, text: string) => files.push({ name, data: JSON.parse(text) as unknown });
  const walk = (abs: string, rel: string) => {
    if (statSync(abs).isDirectory()) {
      for (const e of readdirSync(abs)) if (!e.startsWith(".")) walk(join(abs, e), rel ? `${rel}/${e}` : e);
    } else if (/\.zip$/i.test(abs)) {
      const entries = unzipSync(new Uint8Array(readFileSync(abs)), { filter: (e) => /\.json$/i.test(e.name) && !/(^|\/)(__MACOSX|\.)/.test(e.name) });
      for (const [name, bytes] of Object.entries(entries)) add(name, strFromU8(bytes));
    } else if (/\.json$/i.test(abs)) {
      add(rel || basename(abs), readFileSync(abs, "utf8"));
    }
  };
  for (const input of inputs) {
    const abs = resolve(cwd, input);
    walk(abs, statSync(abs).isDirectory() ? "" : basename(abs));
  }
  return files;
}

export function cmdImport(cwd: string, positional: string[], flags: Flags): number {
  if (!positional.length) throw new Error("Usage: brandrail import <tokens.json | folder | export.zip> [more files…] [--replace] [--primitives]");
  const files = readTokenInputs(cwd, positional);
  if (!files.length) throw new Error("No .json token files found.");
  const res = importTokenFiles(files, { includePrimitives: !!flags.primitives });
  const file = files.length === 1 ? positional[0] : `${files.length} files`;
  const path = (typeof flags.config === "string" ? resolve(cwd, flags.config) : findConfig(cwd)) ?? join(cwd, CONFIG_FILE);
  const config: BrandrailConfig = existsSync(path) ? readConfig(path) : { ...starterConfig, tokens: {} };
  const next = flags.replace ? res.tokens : mergeTokens(config.tokens, res.tokens);
  const d = diffTokens(config.tokens, next);
  writeFileSync(path, `${JSON.stringify({ ...config, tokens: next }, null, 2)}\n`);
  log(`✔ ${res.count} tokens from ${file} (${res.format})${res.primitives ? `, ${res.primitives} palette primitives left out (--primitives to keep)` : ""}`);
  for (const n of res.notes) log(`  · ${n}`);
  for (const i of auditBrandKit(next)) log(`  ${i.severity === "error" ? "✖" : "!"} ${i.message}`);
  log(`✔ ${relative(cwd, path) || CONFIG_FILE}: ${d.changed.length} changed, ${d.added.length} added, ${d.removed.length} removed`);
  log("\nNext: npx brandrail init (to refresh AI rule files), then npx brandrail check");
  return 0;
}
