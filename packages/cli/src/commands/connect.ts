import { join } from "node:path";
import { apiBase, fetchBrandKit } from "../api.ts";
import type { Flags } from "../args.ts";
import { connect, installKit } from "../connect.ts";
import { credentialsPath, storedCredential } from "../credentials.ts";
import { CONFIG_FILE, readConfig } from "../files.ts";
import { log } from "../log.ts";
import { projectFramework, writeMcpConfigs } from "../project.ts";
import { cmdInit } from "./init.ts";

/** Sign in through the browser (or reuse the saved sign-in), then set the project up end to end. */
export async function cmdConnect(cwd: string, flags: Flags): Promise<number> {
  let org: string | undefined;
  const saved = process.env.BRANDRAIL_KEY ? undefined : storedCredential();
  if (process.env.BRANDRAIL_KEY) log("Using BRANDRAIL_KEY from the environment.");
  else if (saved && !flags.force && Date.parse(saved.expiresAt) > Date.now() + 7 * 864e5) {
    try {
      org = (await fetchBrandKit(saved.key)).org;
      log(`✔ already connected to ${org} (sign in again with --force, or \`brandrail logout\`)`);
    } catch {
      log("The saved sign-in no longer works (revoked or expired). Signing in again.");
    }
  }
  if (!org && !process.env.BRANDRAIL_KEY) {
    log(`Connecting this terminal to Brandrail (${apiBase()}).`);
    const r = await connect({ browser: flags.browser !== false, log });
    org = r.org;
    log(`\n✔ connected to ${org}. The key is saved in ${credentialsPath()} (only you can read it), never in this repo.`);
  }
  await cmdInit(cwd, { ...flags, "from-api": true, mcp: false });
  const config = readConfig(join(cwd, CONFIG_FILE));
  const framework = projectFramework(cwd, config, flags);
  writeMcpConfigs(cwd, framework, flags.remote ? "remote" : "local");
  const usesKit = (config.components ?? []).some((c) => c.importPath === "@brandrail/kit");
  if (usesKit && flags.install !== false) installKit(cwd, log);
  log(`\nDone. Restart your AI tool so it picks up the MCP server, then ask it to build something.`);
  if (framework !== "react" && usesKit) log(`(${framework}: import "@brandrail/kit/elements" once at your app entry — the rule files tell the AI the rest.)`);
  return 0;
}
