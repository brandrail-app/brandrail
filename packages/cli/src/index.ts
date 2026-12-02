import { ENGINE_VERSION } from "@brandrail/engine";
import { HELP } from "./help.ts";
import { parseArgs } from "./args.ts";
import { log } from "./log.ts";
import { cmdWhoami, cmdLogout } from "./commands/account.ts";
import { cmdCheck } from "./commands/check.ts";
import { cmdConnect } from "./commands/connect.ts";
import { cmdExport } from "./commands/export.ts";
import { cmdHook } from "./commands/hook.ts";
import { cmdImport } from "./commands/import.ts";
import { cmdInit } from "./commands/init.ts";
import { cmdMigrate } from "./commands/migrate.ts";
import { cmdReport } from "./commands/report.ts";
import { cmdRules } from "./commands/rules.ts";
import { cmdScan } from "./commands/scan.ts";
import { cmdTemplate } from "./commands/template.ts";
import { runLocalMcp } from "./mcp.ts";

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const { cmd, positional, flags } = parseArgs(argv);
  const cwd = process.cwd();
  if (flags.version || cmd === "--version" || cmd === "-v") {
    process.stdout.write(`${ENGINE_VERSION}\n`);
    return 0;
  }
  switch (cmd) {
    case "check":
      return cmdCheck(cwd, positional, flags);
    case "init":
      return cmdInit(cwd, flags);
    case "scan":
      return cmdScan(cwd, positional, flags);
    case "import":
      return cmdImport(cwd, positional, flags);
    case "rules":
      return cmdRules();
    case "template":
      return cmdTemplate(cwd, positional, flags);
    case "export":
      return cmdExport(cwd, positional, flags);
    case "connect":
      return cmdConnect(cwd, flags);
    case "mcp":
      return runLocalMcp(cwd, { framework: typeof flags.framework === "string" ? flags.framework : undefined, report: flags.report === true });
    case "migrate":
      return cmdMigrate(cwd, positional, flags);
    case "report":
      return cmdReport(cwd, flags);
    case "hook":
      return cmdHook(cwd, positional, flags);
    case "whoami":
      return cmdWhoami();
    case "logout":
      return cmdLogout();
    default:
      process.stdout.write(HELP);
      return cmd === "help" || cmd === "--help" || cmd === "-h" ? 0 : 1;
  }
}

main().then(
  (code) => process.exit(code),
  (err: Error) => {
    log(`brandrail: ${err.message}`);
    process.exit(2);
  },
);
