import { dirname } from "node:path";
import type { Flags } from "../args.ts";
import { CONFIG_FILE, findConfig } from "../files.ts";
import { installHook, uninstallHook } from "../hook.ts";
import { log } from "../log.ts";

export function cmdHook(cwd: string, positional: string[], flags: Flags): number {
  const action = positional[0] ?? "install";
  if (action === "uninstall" || action === "remove") {
    const removed = uninstallHook(cwd);
    log(removed ? `✔ removed the Brandrail check from ${removed}` : "No Brandrail pre-commit hook found.");
    return 0;
  }
  if (action !== "install") throw new Error("Usage: brandrail hook install [--fail-below 80] | brandrail hook uninstall");
  const config = findConfig(cwd);
  if (!config) throw new Error(`No ${CONFIG_FILE} here or above. Run \`brandrail connect\` first.`);
  const failBelow = flags["fail-below"] !== undefined ? Number(flags["fail-below"]) : undefined;
  const r = installHook(cwd, { root: dirname(config), failBelow });
  log(`✔ ${r.kind === "husky" ? "added to Husky's" : "installed the"} pre-commit hook (${r.path})`);
  log("  Each commit now checks the staged lines; errors stop the commit, warnings don't.");
  log("  Skip it once with git commit --no-verify. Remove it with brandrail hook uninstall.");
  return 0;
}
