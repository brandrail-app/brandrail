// REF-02 characterisation (08-02): exit code, stdout and stderr of every CLI command, spawned from source.
// Written BEFORE the 08-07 split; must pass unchanged after it. Public repo: generic fixtures only.
//
// Goldens live in test/fixtures/commands/. Regenerate them (only on purpose) with UPDATE_GOLDENS=1; a missing golden
// fails. Temp paths, the repo root, the engine version and dates are masked, so no golden holds a local path.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { runCli, tempDir, walkFiles, type CliResult } from "./helpers.ts";

const REPO = resolve(import.meta.dirname, "../../..");
const GOLDENS = join(import.meta.dirname, "fixtures", "commands");
const UPDATE = process.env.UPDATE_GOLDENS === "1";
const KEY = "br_test_dummy_key";
const API = "http://127.0.0.1:9";
const NOTICE = `brandrail: using ${API} instead of https://www.brandrail.com.au (BRANDRAIL_API_URL)`;

// ---------- masking and goldens ----------

let versionCache: string | undefined;
async function engineVersion(): Promise<string> {
  if (versionCache) return versionCache;
  const r = await runCli(["--version"], { cwd: tempDir("br-cmd-") });
  assert.equal(r.code, 0, r.err);
  versionCache = r.out.trim();
  assert.match(versionCache, /^\d+\.\d+\.\d+/);
  return versionCache;
}

/** A path and the forms it can show up in (realpath, and without macOS's /private prefix). */
function forms(p: string): string[] {
  const all = new Set([p]);
  try {
    all.add(realpathSync(p));
  } catch {
    /* gone already */
  }
  for (const x of [...all]) if (x.startsWith("/private/")) all.add(x.slice("/private".length));
  return [...all];
}

type Dirs = Record<string, string>; // label (e.g. "<PROJ>") → absolute path

function mask(s: string, opts: { dirs?: Dirs; version?: string } = {}): string {
  const pairs: Array<[string, string]> = [];
  for (const [label, p] of Object.entries(opts.dirs ?? {})) for (const f of forms(p)) pairs.push([f, label]);
  for (const f of forms(REPO)) pairs.push([f, "<REPO>"]);
  pairs.sort((a, b) => b[0].length - a[0].length); // longest first, so a project inside a temp dir stays <PROJ>
  let out = s;
  // file:// URLs first (they may percent-encode the path), then plain paths.
  for (const [p, label] of pairs) out = out.split(pathToFileURL(p).href).join(`file://${label}`);
  for (const [p, label] of pairs) out = out.split(p).join(label);
  if (opts.version) out = out.split(opts.version).join("<VERSION>");
  return out;
}

const LOCAL_PATH = /\/Users\/|\/home\/|\/private\/|\/var\/folders\/|file:\/\/\/[A-Za-z]/;

function golden(name: string, text: string): void {
  assert.doesNotMatch(text, LOCAL_PATH, `${name}: unmasked local path`);
  const file = join(GOLDENS, `${name}.txt`);
  if (UPDATE) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return;
  }
  assert.ok(existsSync(file), `missing golden ${name}.txt (run with UPDATE_GOLDENS=1 to create it)`);
  assert.equal(text, readFileSync(file, "utf8"), `golden ${name}.txt`);
}

/** check's run time: "… lines in 13ms · …" (pretty) and "durationMs": 13 (json). */
const maskTime = (s: string) => s.replace(/ in \d+ms · /g, " in <MS>ms · ").replace(/"durationMs": \d+/g, '"durationMs": "<MS>"');

/** One golden per case: exit code, stdout and stderr together, masked. */
async function pin(name: string, r: CliResult, dirs: Dirs = {}): Promise<void> {
  const version = await engineVersion();
  const m = (s: string) => maskTime(mask(s, { dirs, version }));
  golden(name, `exit: ${r.code}\n--- stdout ---\n${m(r.out)}--- stderr ---\n${m(r.err)}`);
}

/** Same exit code and output, run time aside. */
function sameRun(a: CliResult, b: CliResult): void {
  assert.equal(a.code, b.code);
  assert.equal(maskTime(a.out), maskTime(b.out));
  assert.equal(a.err, b.err);
}

// ---------- fixtures ----------

/** A temp folder with a fixed-name project inside it, so the folder name (the report's project) is stable. */
function workspace(name = "acme-app"): { tmp: string; proj: string; dirs: Dirs } {
  const tmp = tempDir("br-cmd-");
  const proj = join(tmp, name);
  mkdirSync(proj);
  return { tmp, proj, dirs: { "<PROJ>": proj, "<TMP>": tmp } };
}

/** Writes credentials.json the way credentials.ts reads it, under the temp HOME's config dir (runCli's default). */
function saveCredential(home: string, expiresAt = "2099-01-01T00:00:00.000Z"): string {
  const file = join(home, "cfg", "credentials.json");
  mkdirSync(dirname(file), { recursive: true });
  const cred = { key: KEY, org: "Acme", slug: "acme", createdAt: "2026-01-01T00:00:00.000Z", expiresAt };
  writeFileSync(file, `${JSON.stringify({ version: 1, profiles: { [API]: cred } }, null, 2)}\n`);
  return file;
}

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** git in a temp repo: no global or system config, and never above the temp folder. */
function git(cwd: string, tmp: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH ?? "", HOME: tmp, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(tmp, "no-gitconfig"), GIT_CEILING_DIRECTORIES: dirname(cwd) },
  });
}

function gitInit(proj: string, tmp: string): void {
  git(proj, tmp, ["init", "-q", "-b", "main"]);
}

/** Env for CLI runs inside a temp git repo: git must not walk above the temp folder. */
const gitEnv = (tmp: string) => ({ GIT_CEILING_DIRECTORIES: tmp, GIT_CONFIG_NOSYSTEM: "1" });

function skipWithoutGit(t: TestContext): boolean {
  if (hasGit) return false;
  t.skip("git isn't on PATH");
  return true;
}

const CONFIG = {
  org: "Acme",
  tokenVersion: "1.2.0",
  tokens: {
    color: {
      brand: { primary: { $type: "color", $value: "#0b5fff" } },
      fg: { default: { $type: "color", $value: "#1f2328" } },
      canvas: { default: { $type: "color", $value: "#ffffff" } },
    },
    space: { unit: { $type: "dimension", $value: "8px" } },
  },
  components: [{ name: "Button", importPath: "@acme/ui", replaces: ["button"] }],
};

const BUTTON = `export function Button() {
  return <button style={{ color: "#123456" }}>Save</button>;
}
`;

const CARD = `export function Card() {
  return <div style={{ background: "#ffffff" }}>Globex</div>;
}
`;

/** A generic Acme project: a hand-written config plus src/Button.tsx with a hardcoded colour. */
function project(): { tmp: string; proj: string; dirs: Dirs } {
  const ws = workspace();
  writeFileSync(join(ws.proj, "brandrail.config.json"), `${JSON.stringify(CONFIG, null, 2)}\n`);
  mkdirSync(join(ws.proj, "src"));
  writeFileSync(join(ws.proj, "src", "Button.tsx"), BUTTON);
  writeFileSync(join(ws.proj, "src", "Card.tsx"), CARD);
  return ws;
}

// ---------- help, unknown command, module-load behaviour ----------

test("help, --help, -h and no command print HELP to stdout and exit 0", async () => {
  const { proj } = workspace();
  const version = await engineVersion();
  const outs: string[] = [];
  for (const args of [[], ["help"], ["--help"], ["-h"]]) {
    const r = await runCli(args, { cwd: proj });
    assert.equal(r.code, 0, `${args.join(" ")}: ${r.err}`);
    assert.equal(r.err, `${NOTICE}\n`, `${args.join(" ")} stderr`);
    outs.push(mask(r.out, { version }));
  }
  golden("help", outs[0]!);
  for (const o of outs) assert.equal(o, outs[0]);
});

test("an unknown command prints HELP to stdout and exits 1", async () => {
  const { proj } = workspace();
  const r = await runCli(["nope"], { cwd: proj });
  assert.equal(r.code, 1);
  golden("help", mask(r.out, { version: await engineVersion() }));
  assert.equal(r.err, `${NOTICE}\n`);
});

test("with BRANDRAIL_API_URL set, the first stderr line of any run is the API notice", async () => {
  const { proj, dirs } = workspace();
  for (const args of [["help"], ["rules"], ["whoami"], ["--version"]]) {
    const r = await runCli(args, { cwd: proj });
    assert.equal(r.err.split("\n")[0], NOTICE, args.join(" "));
    golden("api-notice", mask(`${r.err.split("\n")[0]}\n`, { dirs }));
  }
});

test("an invalid BRANDRAIL_API_URL crashes at module load: exit 1, no stdout", async () => {
  // HELP calls apiBase() at module load, so the error is thrown before main()'s catch (no "brandrail: " prefix,
  // exit 1 not 2). The raw stderr is Node's uncaught-error report with a stack trace, so it has no golden.
  const { proj } = workspace();
  const r = await runCli(["help"], { cwd: proj, env: { BRANDRAIL_API_URL: "not a url" } });
  assert.equal(r.code, 1);
  assert.equal(r.out, "");
  assert.ok(r.err.includes("Error: BRANDRAIL_API_URL isn't a URL: not a url"), r.err);
});

test("--version prints the engine version on stdout", async () => {
  const { proj } = workspace();
  const r = await runCli(["--version"], { cwd: proj });
  assert.equal(r.code, 0);
  assert.equal(r.out, `${await engineVersion()}\n`);
  const v = await runCli(["-v"], { cwd: proj });
  assert.equal(v.code, 0);
  assert.equal(v.out, r.out);
});

// ---------- rules ----------

test("rules lists one rule per line on stdout", async () => {
  const { proj } = workspace();
  const r = await runCli(["rules"], { cwd: proj });
  assert.equal(r.code, 0);
  assert.equal(r.err, `${NOTICE}\n`);
  golden("rules", r.out);
});

// ---------- whoami and logout ----------

test("whoami with no credentials exits 1 with the not-connected message", async () => {
  const { proj, dirs } = workspace();
  const r = await runCli(["whoami"], { cwd: proj });
  assert.equal(r.code, 1);
  assert.ok(r.err.includes("Not connected. Run `npx brandrail connect`"), r.err);
  await pin("whoami-no-key", r, dirs);
});

test("whoami with BRANDRAIL_KEY shows the first 12 characters and the API", async () => {
  const { proj, dirs } = workspace();
  const r = await runCli(["whoami"], { cwd: proj, env: { BRANDRAIL_KEY: KEY } });
  assert.equal(r.code, 0);
  assert.ok(r.err.includes(`Using BRANDRAIL_KEY from the environment (${KEY.slice(0, 12)}…) against ${API}.`), r.err);
  await pin("whoami-env-key", r, dirs);
});

test("whoami with a saved credential names the org and the days left", async () => {
  const { proj, dirs } = workspace();
  const home = tempDir("br-home-");
  saveCredential(home);
  const r = await runCli(["whoami"], { cwd: proj, home });
  assert.equal(r.code, 0);
  assert.match(r.err, /Connected to Acme at http:\/\/127\.0\.0\.1:9 with key br_test_dumm… \(expires in \d+ days\)\./);
  await pin("whoami-saved", { ...r, err: r.err.replace(/expires in \d+ days/, "expires in <DAYS> days") }, { ...dirs, "<HOME>": home });
});

test("whoami with an expired saved credential exits 1", async () => {
  const { proj, dirs } = workspace();
  const home = tempDir("br-home-");
  saveCredential(home, "2020-01-01T00:00:00.000Z");
  const r = await runCli(["whoami"], { cwd: proj, home });
  assert.equal(r.code, 1);
  await pin("whoami-expired", r, { ...dirs, "<HOME>": home });
});

test("logout with nothing saved says so and exits 0", async () => {
  const { proj, dirs } = workspace();
  const r = await runCli(["logout"], { cwd: proj });
  assert.equal(r.code, 0);
  assert.ok(r.err.endsWith("Not signed in.\n"), r.err);
  await pin("logout-none", r, dirs);
});

test("logout removes the saved credential", async () => {
  const { proj, dirs } = workspace();
  const home = tempDir("br-home-");
  const file = saveCredential(home);
  const r = await runCli(["logout"], { cwd: proj, home });
  assert.equal(r.code, 0);
  assert.equal(existsSync(file), false, "credentials.json is gone");
  await pin("logout-saved", r, { ...dirs, "<HOME>": home });
  const again = await runCli(["whoami"], { cwd: proj, home });
  assert.equal(again.code, 1);
});

// ---------- scan (usage path only: never launches a browser) ----------

test("scan with no URL exits 2 with the usage line", async () => {
  const { proj, dirs } = workspace();
  const r = await runCli(["scan"], { cwd: proj });
  assert.equal(r.code, 2);
  assert.equal(r.out, "");
  assert.ok(r.err.includes("brandrail: Usage: brandrail scan <url> "), r.err);
  await pin("scan-usage", r, dirs);
});

// ---------- hook ----------

test("hook install writes .git/hooks/pre-commit; uninstall removes our block", async (t) => {
  if (skipWithoutGit(t)) return;
  const { tmp, proj, dirs } = project();
  gitInit(proj, tmp);
  const env = gitEnv(tmp);
  const r = await runCli(["hook", "install"], { cwd: proj, env });
  assert.equal(r.code, 0, r.err);
  await pin("hook-install", r, dirs);
  const hook = join(proj, ".git", "hooks", "pre-commit");
  assert.ok(existsSync(hook));
  golden("hook-pre-commit", mask(readFileSync(hook, "utf8"), { dirs }));

  const fb = await runCli(["hook", "install", "--fail-below", "80"], { cwd: proj, env });
  assert.equal(fb.code, 0, fb.err);
  golden("hook-pre-commit-fail-below", mask(readFileSync(hook, "utf8"), { dirs }));

  const u = await runCli(["hook", "uninstall"], { cwd: proj, env });
  assert.equal(u.code, 0, u.err);
  await pin("hook-uninstall", u, dirs);
  assert.ok(!readFileSync(hook, "utf8").includes("brandrail check"), "our block is gone");

  const again = await runCli(["hook", "remove"], { cwd: proj, env });
  assert.equal(again.code, 0);
  await pin("hook-uninstall-none", again, dirs);
});

test("hook install with no config exits 2", async (t) => {
  if (skipWithoutGit(t)) return;
  const { tmp, proj, dirs } = workspace();
  gitInit(proj, tmp);
  const r = await runCli(["hook", "install"], { cwd: proj, env: gitEnv(tmp) });
  assert.equal(r.code, 2);
  await pin("hook-no-config", r, dirs);
});

test("hook outside a git repository exits 2", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["hook"], { cwd: proj, env: { GIT_CEILING_DIRECTORIES: dirname(proj) } });
  assert.equal(r.code, 2);
  await pin("hook-no-git", r, dirs);
});

test("hook with an unknown action exits 2 with the usage line", async () => {
  const { proj, dirs } = workspace();
  const r = await runCli(["hook", "bogus"], { cwd: proj });
  assert.equal(r.code, 2);
  assert.ok(r.err.includes("brandrail: Usage: brandrail hook install"), r.err);
  await pin("hook-bogus", r, dirs);
});

// ---------- shared for the project commands ----------

/** Every file under dir (sorted, relative) with its content, masked: one golden for a whole folder of output. */
function filesText(dir: string, dirs: Dirs, only?: (rel: string) => boolean): string {
  const rels = walkFiles(dir)
    .map((p) => relative(dir, p).split(sep).join("/"))
    .filter((r) => (only ? only(r) : true))
    .sort();
  return rels.map((r) => `=== ${r} ===\n${mask(readFileSync(join(dir, r), "utf8"), { dirs })}`).join("\n");
}

function goldenJson(name: string, value: unknown): void {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  assert.doesNotMatch(text, LOCAL_PATH, `${name}: unmasked local path`);
  const file = join(GOLDENS, `${name}.json`);
  if (UPDATE) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return;
  }
  assert.ok(existsSync(file), `missing golden ${name}.json (run with UPDATE_GOLDENS=1 to create it)`);
  assert.deepEqual(value, JSON.parse(readFileSync(file, "utf8")), `golden ${name}.json`);
}

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
/** The handover report prints today's date (en-AU, e.g. "2 December 2026"). */
const maskDate = (s: string) => s.replace(new RegExp(`\\b\\d{1,2} (?:${MONTHS}) \\d{4}\\b`, "g"), "<DATE>");

// ---------- check ----------

test("check with no config and no key exits 2", async () => {
  const { proj, dirs } = workspace();
  const r = await runCli(["check"], { cwd: proj });
  assert.equal(r.code, 2);
  assert.ok(r.err.includes("No brandrail.config.json found."), r.err);
  await pin("check-no-config", r, dirs);
});

test("check pretty (NO_COLOR), and --no-color gives the same", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["check"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  await pin("check-pretty", r, dirs);
  const plain = await runCli(["check", "--no-color"], { cwd: proj });
  sameRun(plain, r);
});

test("check --format json, and --format=json gives the same", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["check", "--format", "json"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  await pin("check-json", r, dirs);
  const eq = await runCli(["check", "--format=json"], { cwd: proj });
  sameRun(eq, r);
  const report = JSON.parse(r.out) as { counts: { error: number } };
  assert.ok(report.counts.error > 0, "the #123456 fixture is an error");
});

test("check --format markdown and --format github", async () => {
  const { proj, dirs } = project();
  const md = await runCli(["check", "--format", "markdown"], { cwd: proj });
  assert.equal(md.code, 0, md.err);
  await pin("check-markdown", md, dirs);
  const mdT = await runCli(["check", "--format", "markdown", "--fail-below", "50"], { cwd: proj });
  await pin("check-markdown-threshold", mdT, dirs);
  const gh = await runCli(["check", "--format", "github"], { cwd: proj });
  assert.equal(gh.code, 0, gh.err);
  await pin("check-github", gh, dirs);
});

test("check --strict exits 1 on an error", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["check", "--strict"], { cwd: proj });
  assert.equal(r.code, 1);
  await pin("check-strict", r, dirs);
});

test("check --fail-below 100 exits 1; --fail-below=0 exits 0", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["check", "--fail-below", "100"], { cwd: proj });
  assert.equal(r.code, 1);
  await pin("check-fail-below", r, dirs);
  const zero = await runCli(["check", "--fail-below=0"], { cwd: proj });
  assert.equal(zero.code, 0);
});

test("check a named path only checks that file", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["check", "src/Card.tsx", "--format", "json"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  await pin("check-path", r, dirs);
});

test("check --config <path> from another folder", async () => {
  const { tmp, proj, dirs } = project();
  const r = await runCli(["check", "--config", "acme-app/brandrail.config.json"], { cwd: tmp });
  assert.equal(r.code, 0, r.err);
  await pin("check-config", r, dirs);
  const same = await runCli(["check"], { cwd: proj });
  assert.equal(maskTime(r.out), maskTime(same.out), "same findings as from the project folder");
});

test("check --upload without a key warns and still exits on the result", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["check", "--upload"], { cwd: proj });
  assert.equal(r.code, 0);
  await pin("check-upload-no-key", r, dirs);
});

test("check --staged checks only the staged lines", async (t) => {
  if (skipWithoutGit(t)) return;
  const { tmp, proj, dirs } = project();
  gitInit(proj, tmp);
  git(proj, tmp, ["add", "-A"]);
  git(proj, tmp, ["commit", "-q", "-m", "initial"]);
  const env = gitEnv(tmp);

  const none = await runCli(["check", "--staged"], { cwd: proj, env });
  assert.equal(none.code, 0, none.err);
  await pin("check-staged-nothing", none, dirs);

  writeFileSync(join(proj, "src", "Banner.tsx"), `export const Banner = () => <p style={{ color: "#abcdef" }}>Globex</p>;\n`);
  git(proj, tmp, ["add", "src/Banner.tsx"]);
  const r = await runCli(["check", "--staged", "--strict"], { cwd: proj, env });
  assert.equal(r.code, 1);
  await pin("check-staged", r, dirs);
});

test("check --changed <base> and bare --changed (boolean: origin/main)", async (t) => {
  if (skipWithoutGit(t)) return;
  const { tmp, proj, dirs } = project();
  gitInit(proj, tmp);
  git(proj, tmp, ["add", "-A"]);
  git(proj, tmp, ["commit", "-q", "-m", "initial"]);
  git(proj, tmp, ["checkout", "-q", "-b", "feature"]);
  writeFileSync(join(proj, "src", "Card.tsx"), CARD.replace("#ffffff", "#abcdef"));
  git(proj, tmp, ["commit", "-q", "-am", "card colour"]);
  const env = gitEnv(tmp);

  const r = await runCli(["check", "--changed", "main", "--format", "json"], { cwd: proj, env });
  assert.equal(r.code, 0, r.err);
  await pin("check-changed", r, dirs);

  // No value: --changed is true and the base is origin/main, which this repo doesn't have.
  const bare = await runCli(["check", "--changed"], { cwd: proj, env });
  assert.equal(bare.code, 0, bare.err);
  await pin("check-changed-bare", bare, dirs);
});

// ---------- init edge cases (the basics are in tokens-path and mcp-config tests) ----------

test("init twice: the second run keeps the config and refreshes the rule files", async () => {
  const { tmp, proj, dirs } = workspace();
  const first = await runCli(["init"], { cwd: proj, env: gitEnv(tmp) });
  assert.equal(first.code, 0, first.err);
  await pin("init-first", first, dirs);
  const config = readFileSync(join(proj, "brandrail.config.json"), "utf8");
  golden("init-config", mask(config, { dirs }));
  const second = await runCli(["init"], { cwd: proj, env: gitEnv(tmp) });
  assert.equal(second.code, 0, second.err);
  await pin("init-existing", second, dirs);
  assert.equal(readFileSync(join(proj, "brandrail.config.json"), "utf8"), config);
});

test("init --force rewrites the config from the starter, keeping local settings", async () => {
  // Characterised: --force merges the starter over the existing config (mergeProjectConfig), so "org" stays.
  const { proj, dirs } = project();
  const r = await runCli(["init", "--force", "--no-rules"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  await pin("init-force", r, dirs);
  const text = readFileSync(join(proj, "brandrail.config.json"), "utf8");
  golden("init-force-config", mask(text, { dirs }));
  assert.notEqual(text, `${JSON.stringify(CONFIG, null, 2)}\n`);
});

test("init --no-tokens-css skips the CSS file", async () => {
  const { proj, dirs } = workspace();
  mkdirSync(join(proj, "src"));
  const r = await runCli(["init", "--no-tokens-css", "--no-rules", "--framework", "vue"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  await pin("init-no-tokens-css", r, dirs);
  assert.equal(existsSync(join(proj, "src", "brandrail.tokens.css")), false);
});

test("init --framework bogus exits 2 (after writing the config)", async () => {
  const { proj, dirs } = workspace();
  const r = await runCli(["init", "--framework", "bogus"], { cwd: proj });
  assert.equal(r.code, 2);
  await pin("init-bad-framework", r, dirs);
  assert.equal(existsSync(join(proj, "brandrail.config.json")), true);
});

// ---------- migrate ----------

test("migrate prints the migration status", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["migrate"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  await pin("migrate", r, dirs);
  const top = await runCli(["migrate", "--top", "1"], { cwd: proj });
  assert.equal(top.code, 0, top.err);
  await pin("migrate-top", top, dirs);
});

test("migrate --json and --format json", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["migrate", "--json"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  assert.equal(mask(r.err, { dirs }), `${NOTICE}\n`);
  goldenJson("migrate", JSON.parse(mask(r.out, { dirs })));
  const f = await runCli(["migrate", "--format", "json"], { cwd: proj });
  assert.equal(f.out, r.out);
});

// ---------- report ----------

test("report writes brandrail-report.html", async () => {
  const { tmp, proj, dirs } = project();
  const r = await runCli(["report"], { cwd: proj, env: { ...gitEnv(tmp), TZ: "Australia/Perth" } });
  assert.equal(r.code, 0, r.err);
  await pin("report", r, dirs);
  const html = readFileSync(join(proj, "brandrail-report.html"), "utf8");
  golden("report-html", maskDate(mask(html, { dirs, version: await engineVersion() })));

  const out = await runCli(["report", "--out", "docs/handover.html"], { cwd: proj, env: gitEnv(tmp) });
  assert.equal(out.code, 2, "--out into a missing folder fails today");
  await pin("report-out-missing-dir", out, dirs);
  mkdirSync(join(proj, "docs"));
  const ok = await runCli(["report", "--out", "docs/handover.html"], { cwd: proj, env: gitEnv(tmp) });
  assert.equal(ok.code, 0, ok.err);
  await pin("report-out", ok, dirs);
});

// ---------- import ----------

const DTCG = {
  color: {
    brand: {
      primary: { $type: "color", $value: "#123456" },
      secondary: { $type: "color", $value: "#abcdef" },
    },
  },
};

test("import with no files exits 2 with the usage line", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["import"], { cwd: proj });
  assert.equal(r.code, 2);
  await pin("import-usage", r, dirs);
});

test("import merges DTCG tokens into the config; --replace replaces them", async () => {
  const { proj, dirs } = project();
  writeFileSync(join(proj, "acme-tokens.json"), JSON.stringify(DTCG, null, 2));
  const r = await runCli(["import", "acme-tokens.json"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  await pin("import-merge", r, dirs);
  golden("import-merge-config", mask(readFileSync(join(proj, "brandrail.config.json"), "utf8"), { dirs }));

  const rep = await runCli(["import", "acme-tokens.json", "--replace"], { cwd: proj });
  assert.equal(rep.code, 0, rep.err);
  await pin("import-replace", rep, dirs);
  golden("import-replace-config", mask(readFileSync(join(proj, "brandrail.config.json"), "utf8"), { dirs }));
});

test("import with no config starts from the starter config", async () => {
  const { proj, dirs } = workspace();
  mkdirSync(join(proj, "tokens"));
  writeFileSync(join(proj, "tokens", "globex.json"), JSON.stringify(DTCG));
  const r = await runCli(["import", "tokens"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  await pin("import-folder-no-config", r, dirs);
  golden("import-folder-no-config-config", mask(readFileSync(join(proj, "brandrail.config.json"), "utf8"), { dirs }));
});

test("import of a folder without JSON exits 2", async () => {
  const { proj, dirs } = project();
  mkdirSync(join(proj, "empty"));
  const r = await runCli(["import", "empty"], { cwd: proj });
  assert.equal(r.code, 2);
  await pin("import-no-json", r, dirs);
});

// ---------- export ----------

test("export with no format lists the formats", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["export"], { cwd: proj });
  assert.equal(r.code, 0);
  await pin("export-list", r, dirs);
});

test("export css writes the CSS file", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["export", "css", "--out", "out"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  await pin("export-css", r, dirs);
  golden("export-css-files", filesText(join(proj, "out"), dirs));
});

test("export with several formats writes a folder per format", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["export", "json", "tailwind", "--out", "out"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  await pin("export-multi", r, dirs);
  golden("export-multi-files", filesText(join(proj, "out"), dirs));
});

test("export bogus exits 2", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["export", "bogus"], { cwd: proj });
  assert.equal(r.code, 2);
  await pin("export-bogus", r, dirs);
});

// ---------- template ----------

test("template with no name lists the templates", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["template"], { cwd: proj });
  assert.equal(r.code, 0);
  await pin("template-list", r, dirs);
});

test("template list writes the page; again without --force exits 2; --force overwrites", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["template", "list", "--out", "pages"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  await pin("template-write", r, dirs);
  golden("template-write-files", filesText(join(proj, "pages"), dirs));

  const clash = await runCli(["template", "list", "--out", "pages"], { cwd: proj });
  assert.equal(clash.code, 2);
  await pin("template-clash", clash, dirs);

  const force = await runCli(["template", "list", "--out", "pages", "--force"], { cwd: proj });
  assert.equal(force.code, 0, force.err);
  assert.equal(force.err, r.err);
});

test("template with an unknown name exits 2", async () => {
  const { proj, dirs } = project();
  const r = await runCli(["template", "zzqx"], { cwd: proj });
  assert.equal(r.code, 2);
  await pin("template-unknown", r, dirs);
});
