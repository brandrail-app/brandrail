import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { FRAMEWORK_LABEL, findTemplate, renderTemplate, templateList } from "@brandrail/engine";
import type { Flags } from "../args.ts";
import { log } from "../log.ts";
import { loadConfig, projectFramework } from "../project.ts";

export async function cmdTemplate(cwd: string, positional: string[], flags: Flags): Promise<number> {
  if (!positional.length) {
    process.stdout.write(`Page templates, built from your registry's components:\n${templateList()}\n\nUsage: brandrail template <name> [--framework react|angular|vue|html] [--out <folder>] [--force]\n`);
    return 0;
  }
  const template = findTemplate(positional.join(" "));
  if (!template) throw new Error(`No template matches "${positional.join(" ")}". Run \`brandrail template\` for the list.`);
  const { config } = await loadConfig(cwd, flags);
  const framework = projectFramework(cwd, config, flags);
  const r = renderTemplate(config, template, framework);
  const dir = resolve(cwd, typeof flags.out === "string" ? flags.out : ".");
  const clash = r.files.map((f) => join(dir, f.path)).filter((p) => existsSync(p));
  if (clash.length && !flags.force) throw new Error(`Already exists: ${clash.map((p) => relative(cwd, p)).join(", ")}. Use --out <folder> or --force.`);
  mkdirSync(dir, { recursive: true });
  for (const f of r.files) writeFileSync(join(dir, f.path), f.content);
  log(`✔ ${template.name} (${FRAMEWORK_LABEL[framework]}): ${r.files.map((f) => relative(cwd, join(dir, f.path))).join(", ")}`);
  for (const s of r.setup) log(`  · ${s.replace(/\`/g, "")}`);
  const missing = r.parts.filter((p) => !p.component);
  if (missing.length) log(`  ! No component in your registry for: ${missing.map((p) => p.part).join(", ")}. Those spots have a comment saying what goes there.`);
  log(`\nNext: rename the sample data and labels, then npx brandrail check ${relative(cwd, dir) || "."}`);
  return 0;
}
