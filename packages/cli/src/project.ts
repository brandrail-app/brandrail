import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  detectFramework,
  FRAMEWORKS,
  generateInstructions,
  isFramework,
  MIGRATE_AGENT_FILE,
  MIGRATE_SKILL_FILE,
  migrationAgent,
  migrationSkill,
  ruleFileContent,
  tokensCssContent,
  mcpClientConfigs,
  mcpLocalConfigs,
  RULE_FILES,
  type BrandrailConfig,
  type Framework,
} from "@brandrail/engine";
import { apiBase, fetchBrandKit } from "./api.ts";
import type { Flags } from "./args.ts";
import { resolveKey } from "./credentials.ts";
import { CONFIG_FILE, findConfig, readConfig } from "./files.ts";
import { log } from "./log.ts";

function readJson(path: string): unknown {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

export async function loadConfig(cwd: string, flags: Flags): Promise<{ config: BrandrailConfig; source: string }> {
  const explicit = typeof flags.config === "string" ? resolve(cwd, flags.config) : null;
  const path = explicit ?? findConfig(cwd);
  if (path) return { config: readConfig(path), source: relative(cwd, path) || CONFIG_FILE };
  const key = resolveKey();
  if (key) {
    const { config } = await fetchBrandKit(key);
    return { config, source: `${apiBase()} (published Brand Kit)` };
  }
  throw new Error(`No ${CONFIG_FILE} found. Run \`npx brandrail init\` first, or run \`npx brandrail connect\` to use your published Brand Kit.`);
}

export function tokensCssPath(root: string, config: BrandrailConfig, flags: Flags): string {
  if (typeof flags["tokens-css"] === "string") return flags["tokens-css"];
  if (config.tokensCss) return config.tokensCss;
  return existsSync(join(root, "src")) ? "src/brandrail.tokens.css" : "brandrail.tokens.css";
}

/**
 * The tokens file must be a .css file inside the project. A cloned repo's config (or a reply from the server)
 * can't make `init` write anywhere else, e.g. over ~/.bashrc, including through a symlink.
 */
export function safeTokensCssTarget(root: string, rel: string): string {
  const fail = (why: string) => new Error(`Won't write the tokens file to "${rel}": ${why}. Set "tokensCss" in ${CONFIG_FILE} to a .css path inside this project.`);
  if (!rel || isAbsolute(rel) || /^[a-z]:/i.test(rel) || rel.includes("\0")) throw fail("it has to be a relative path");
  if (!/\.css$/i.test(rel)) throw fail("it has to end in .css");
  const top = realpathSync(root);
  const abs = resolve(top, rel);
  const inside = (p: string) => p === top || p.startsWith(top + sep);
  if (!inside(abs)) throw fail("it's outside the project");
  // Follow whatever already exists on the way there: no folder or file on the path may lead out of the project.
  let probe = abs;
  while (!existsSync(probe) && dirname(probe) !== probe) probe = dirname(probe);
  if (!inside(realpathSync(probe))) throw fail("it leads outside the project through a link");
  if (existsSync(abs) && lstatSync(abs).isSymbolicLink()) throw fail("it's a link");
  return abs;
}

export function writeTokensCss(root: string, rel: string, config: BrandrailConfig, org?: string): boolean {
  const abs = safeTokensCssTarget(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  const { css, usesKit } = tokensCssContent(config, org);
  writeFileSync(abs, css);
  return usesKit;
}

export function writeRuleFiles(root: string, config: BrandrailConfig, org?: string, tokensCss?: string): string[] {
  const md = generateInstructions(config, { org, tokensCss });
  const written: string[] = [];
  for (const { file, readBy } of RULE_FILES) {
    const abs = join(root, file);
    mkdirSync(dirname(abs), { recursive: true });
    const before = existsSync(abs) ? readFileSync(abs, "utf8") : "";
    writeFileSync(abs, ruleFileContent(file, md, before));
    written.push(`${file}  (${readBy})`);
  }
  // Claude Code migration skill + subagent, with mappings for the UI libraries this project uses.
  const pkg = readJson(join(root, "package.json"));
  for (const [file, content, readBy] of [
    [MIGRATE_SKILL_FILE, migrationSkill(config, { org, pkg }), "Claude Code skill: migrate to the design system"],
    [MIGRATE_AGENT_FILE, migrationAgent({ org }), "Claude Code agent: brandrail-migrator"],
  ] as const) {
    const abs = join(root, file);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    written.push(`${file}  (${readBy})`);
  }
  return written;
}

/** Adds the brandrail server to project MCP configs, keeping any other servers already there. */
export function writeMcpConfigs(root: string, framework: Framework, mode: "local" | "remote" = "remote"): void {
  // The framework rides on the URL so every tool call answers in it (React is the default).
  const url = `${apiBase()}/api/mcp${framework === "react" ? "" : `?framework=${framework}`}`;
  const configs = mode === "local" ? mcpLocalConfigs(framework) : mcpClientConfigs(url);
  for (const c of configs) {
    if (!c.projectFile) continue;
    const abs = join(root, c.file);
    mkdirSync(dirname(abs), { recursive: true });
    const ours = JSON.parse(c.content) as Record<string, Record<string, unknown> | unknown[]>;
    let merged = ours;
    if (existsSync(abs)) {
      try {
        const existing = JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>;
        merged = { ...existing } as typeof ours;
        for (const [k, v] of Object.entries(ours)) {
          if (k === "mcpServers" || k === "servers") {
            // Replace our own entry whole (switching between hosted and local mode), keep everyone else's.
            merged[k] = { ...((existing[k] as Record<string, unknown>) ?? {}), ...(v as Record<string, unknown>) };
          } else if (Array.isArray(v)) {
            const prev = (Array.isArray(existing[k]) ? existing[k] : []) as Array<{ id?: string }>;
            merged[k] = [...prev.filter((x) => !v.some((y) => (y as { id?: string }).id === x.id)), ...v];
          } else merged[k] = { ...((existing[k] as Record<string, unknown>) ?? {}), ...v };
        }
      } catch {
        log(`warning: ${c.file} isn't valid JSON; left unchanged`);
        continue;
      }
    }
    writeFileSync(abs, `${JSON.stringify(merged, null, 2)}\n`);
    log(`✔ added brandrail to ${c.file}  (${c.name})`);
  }
  for (const c of configs.filter((x) => !x.projectFile)) {
    log(`\n${c.name}: ${c.command ? `run\n  ${c.command}\nor add` : "add"} to ${c.file}:\n${c.content.replace(/^/gm, "  ")}`);
  }
  if (mode === "remote") log("\nSet BRANDRAIL_KEY in your shell (an API key from Dashboard → Connect) before starting the AI tool.");
  else log("\nThe AI tools start `npx brandrail mcp` on this machine: it uses your saved sign-in, and checks code locally.");
}

/** --framework, else what the config already says, else detected from the nearest package.json. */
export function projectFramework(cwd: string, config: BrandrailConfig, flags: Flags): Framework {
  const asked = flags.framework;
  if (typeof asked === "string") {
    if (!isFramework(asked)) throw new Error(`Unknown --framework "${asked}". Use one of: ${FRAMEWORKS.join(", ")}.`);
    return asked;
  }
  if (config.framework && isFramework(config.framework)) return config.framework;
  const pkg = join(cwd, "package.json");
  if (!existsSync(pkg)) return detectFramework(null);
  try {
    return detectFramework(JSON.parse(readFileSync(pkg, "utf8")));
  } catch {
    return "react";
  }
}
