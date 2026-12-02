import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FRAMEWORK_LABEL, mergeProjectConfig, starterConfig, type BrandrailConfig } from "@brandrail/engine";
import { fetchBrandKit } from "../api.ts";
import type { Flags } from "../args.ts";
import { NO_KEY, resolveKey } from "../credentials.ts";
import { CONFIG_FILE, readConfig } from "../files.ts";
import { log } from "../log.ts";
import { projectFramework, tokensCssPath, writeMcpConfigs, writeRuleFiles, writeTokensCss } from "../project.ts";

export async function cmdInit(cwd: string, flags: Flags): Promise<number> {
  const target = join(cwd, CONFIG_FILE);
  let config: BrandrailConfig = starterConfig;
  let org: string | undefined;
  if (flags["from-api"]) {
    const key = resolveKey();
    if (!key) throw new Error(`--from-api: ${NO_KEY}`);
    const pinned = existsSync(target) ? readConfig(target).brandKitVersion : undefined;
    const res = await fetchBrandKit(key, pinned);
    config = { $schema: starterConfig.$schema, ...res.config, ...(pinned ? { brandKitVersion: pinned } : {}) };
    org = res.org;
    if (pinned && res.latestVersion && res.latestVersion !== pinned) log(`Pinned to Brand Kit v${pinned} (v${res.latestVersion} is the latest). Remove "brandKitVersion" from ${CONFIG_FILE} to follow the latest.`);
  }
  if (existsSync(target) && !flags.force && !flags["from-api"]) {
    log(`${CONFIG_FILE} already exists (use --force to overwrite). Updating rule files from it.`);
    config = readConfig(target);
    org ??= config.org;
  } else {
    if (existsSync(target)) {
      // Keep local settings (ignore, rules, tokensCss) when refreshing tokens from the API.
      const prev = readConfig(target);
      config = mergeProjectConfig(prev, config);
    }
    writeFileSync(target, `${JSON.stringify(config, null, 2)}\n`);
    log(`✔ wrote ${CONFIG_FILE}${org ? ` from ${org}'s Brand Kit` : " (starter tokens — edit them or use --from-api)"}`);
  }
  const framework = projectFramework(cwd, config, flags);
  if (config.framework !== framework) {
    config = { ...config, framework };
    writeFileSync(target, `${JSON.stringify(config, null, 2)}\n`);
  }
  log(`✔ framework: ${FRAMEWORK_LABEL[framework]}${flags.framework ? "" : " (detected; change with --framework)"}`);
  const css = flags["tokens-css"] === false ? undefined : tokensCssPath(cwd, config, flags);
  if (css) {
    const kit = writeTokensCss(cwd, css, config, org);
    log(`✔ wrote ${css}  (the Brand Kit as CSS variables${kit ? ", and @brandrail/kit themed from it" : ""} — import it once at your app entry)`);
  }
  if (flags.rules !== false) for (const f of writeRuleFiles(cwd, config, org, css)) log(`✔ updated ${f}`);
  // Local (stdio) by default, like `connect`: works without an account and keeps code on the machine.
  if (flags.mcp) writeMcpConfigs(cwd, framework, flags.remote ? "remote" : "local");
  log("\nNext: npx brandrail check");
  return 0;
}
