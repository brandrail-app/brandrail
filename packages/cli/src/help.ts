import { ENGINE_VERSION } from "@brandrail/engine";
import { apiBase } from "./api.ts";

export const HELP = `brandrail ${ENGINE_VERSION} — check that UI follows your design system

Usage
  brandrail connect            Sign in through the browser and set this project up: Brand Kit, AI rule files,
                               MCP server for Claude Code / Cursor / Copilot, and the UI kit
  brandrail check [paths...]   Scan files and print violations
  brandrail hook install       Check staged lines before every commit (errors stop the commit); hook uninstall removes it
  brandrail init               Create brandrail.config.json and AI rule files
  brandrail migrate [paths...] What's left on the way to the design system: per library and per file
  brandrail report             Write a shareable HTML handover report (paths and counts, no code)
  brandrail mcp                Run the MCP server on this machine (AI tools start it; code never leaves it)
  brandrail whoami | logout    Show or remove the saved sign-in
  brandrail scan <url>         Check a running page (localhost, staging, behind a login) in a real browser
  brandrail import <files…>   Load tokens into the config: DTCG, Tokens Studio, Figma variables JSON, or Figma's Export modes ZIP
  brandrail rules              List the rules
  brandrail template [name]    Start a page (list, detail, form, settings, dashboard, sign-in) from your components
  brandrail export <formats…>  Write the Brand Kit for other platforms: ios, compose, android-xml, react-native, flutter, css, tailwind, json

Options for check
  --config <file>        Config file (default: nearest brandrail.config.json)
  --format <fmt>         pretty | json | markdown | github   (default: pretty)
  --fail-below <score>   Exit 1 when the brand score is lower (default: off)
  --changed [base]       Only report lines changed vs base branch (default: origin/main)
  --staged               Only the lines staged for the next commit (what the pre-commit hook runs)
  --strict               Exit 1 on any error (warnings never fail)
  --upload               Send the result to Brandrail (needs \`brandrail connect\` or BRANDRAIL_KEY)
  --no-color             Plain output

Options for init
  --from-api             Pull the published Brand Kit (needs \`brandrail connect\` or BRANDRAIL_KEY)
  --no-rules             Don't write AGENTS.md (Codex), CLAUDE.md, Cursor, Copilot, Windsurf, Gemini rule files
  --mcp                  Also add the Brandrail MCP server to .mcp.json, .cursor/mcp.json, .vscode/mcp.json
                         and print the Codex / Windsurf config
  --framework <name>     react | angular | vue | svelte | solid | web-components | html (default: detected from package.json)
  --tokens-css <file>    Where to write the CSS variables (default src/brandrail.tokens.css); --no-tokens-css to skip
  --force                Overwrite an existing brandrail.config.json

Options for connect
  --no-browser           Print the approval link instead of opening it
  --no-install           Don't add @brandrail/kit to package.json
  --remote               Point AI tools at the hosted MCP server instead of the local one
  --framework, --tokens-css, --no-rules   As for init

Options for migrate
  --json                 Machine-readable output
  --top <n>              How many files to list (default 15)
  --upload               Store the result in the dashboard (scores and counts, never code)

Options for report
  --out <file>           Where to write it (default brandrail-report.html)

Options for mcp
  --framework <name>     Override the detected framework
  --report               Also send brand scores (never code) to the dashboard

Options for scan
  --pages <n>            Also scan pages it links to, up to n in total (default 1, max 20)
  --storage-state <file> Playwright storage state with your login cookies
  --wait <ms>            Extra wait after load, for client-rendered apps
  --width <px>           Viewport width (default 1280)
  --format, --fail-below, --upload   As for check
  Needs Playwright: npm i -D playwright && npx playwright install chromium

Options for import
  --replace              Replace the config's tokens instead of merging
  --primitives           Keep raw palette ramps (gray.100…900) that semantic tokens point at

Options for export
  --out <folder>         Where to write (default: here; with several formats, a folder per format)
  --from-api             Use the published Brand Kit instead of brandrail.config.json

Options for template
  --framework <name>     Override the detected framework
  --out <folder>         Where to write the files (default: here)
  --force                Overwrite files that already exist

Environment
  BRANDRAIL_KEY          API key from Dashboard → Connect (CI). Otherwise the key saved by \`brandrail connect\`
  BRANDRAIL_API_URL      Brandrail URL (default ${apiBase()})
`;
