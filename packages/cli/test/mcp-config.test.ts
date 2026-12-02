import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fakeApi, runCli, tempDir, walkFiles } from "./helpers.ts";

// MCP config files are meant to be committed, so they carry only placeholders that the AI tool fills in from the
// environment or a prompt. The key itself must never land in a project file, and env keys are never saved.

const KEY = "br_test_dummy_key";
type Entry = { type?: string; url?: string; command?: string; args?: string[]; headers?: { Authorization?: string } };
type McpFile = { mcpServers?: Record<string, Entry>; servers?: Record<string, Entry>; inputs?: Array<{ id: string }> };

const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8")) as McpFile;

function project() {
  const proj = tempDir("br-proj-");
  mkdirSync(join(proj, "src"));
  return proj;
}

/** Fails if any file under dir contains the key. Reads every file as text. */
function assertKeyNowhere(dir: string) {
  if (!existsSync(dir)) return;
  for (const f of walkFiles(dir)) assert.ok(!readFileSync(f, "utf8").includes(KEY), `the key was written to ${f}`);
}

function assertRemotePlaceholders(proj: string) {
  const claude = readJson(join(proj, ".mcp.json")).mcpServers?.brandrail;
  const cursor = readJson(join(proj, ".cursor", "mcp.json")).mcpServers?.brandrail;
  const vscodeFile = readJson(join(proj, ".vscode", "mcp.json"));
  const vscode = vscodeFile.servers?.brandrail;
  assert.equal(claude?.headers?.Authorization, "Bearer ${BRANDRAIL_KEY}");
  assert.equal(cursor?.headers?.Authorization, "Bearer ${env:BRANDRAIL_KEY}");
  assert.equal(vscode?.headers?.Authorization, "Bearer ${input:brandrail-key}");
  assert.ok(vscodeFile.inputs?.some((i) => i.id === "brandrail-key"));
  for (const e of [claude, cursor, vscode]) assert.equal(new URL(e?.url ?? "").pathname, "/api/mcp", e?.url);
}

function assertLocalEntries(proj: string) {
  const claude = readJson(join(proj, ".mcp.json")).mcpServers?.brandrail;
  const cursor = readJson(join(proj, ".cursor", "mcp.json")).mcpServers?.brandrail;
  const vscode = readJson(join(proj, ".vscode", "mcp.json")).servers?.brandrail;
  assert.equal(claude?.type, "stdio");
  assert.equal(vscode?.type, "stdio");
  for (const e of [claude, cursor, vscode]) {
    assert.equal(e?.command, "npx");
    assert.deepEqual(e?.args?.slice(0, 3), ["-y", "brandrail", "mcp"]);
    assert.equal(e?.headers, undefined);
  }
}

test("init --mcp --remote writes key placeholders and never the key", async () => {
  const proj = project();
  const r = await runCli(["init", "--mcp", "--remote", "--no-rules"], { cwd: proj, env: { BRANDRAIL_KEY: KEY } });
  assert.equal(r.code, 0, r.err);
  assertRemotePlaceholders(proj);
  assertKeyNowhere(proj);
});

test("init --mcp writes the local stdio server", async () => {
  const proj = project();
  const r = await runCli(["init", "--mcp", "--no-rules"], { cwd: proj, env: { BRANDRAIL_KEY: KEY } });
  assert.equal(r.code, 0, r.err);
  assertLocalEntries(proj);
  assertKeyNowhere(proj);
});

test("init --mcp keeps other servers already in .mcp.json", async () => {
  const proj = project();
  const other = { type: "stdio", command: "acme-mcp", args: ["serve"] };
  writeFileSync(join(proj, ".mcp.json"), JSON.stringify({ mcpServers: { acme: other } }));
  const r = await runCli(["init", "--mcp", "--remote", "--no-rules"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  const servers = readJson(join(proj, ".mcp.json")).mcpServers ?? {};
  assert.deepEqual(servers.acme, other);
  assert.equal(servers.brandrail?.headers?.Authorization, "Bearer ${BRANDRAIL_KEY}");
});

test("init --mcp leaves an invalid .mcp.json byte for byte", async () => {
  const proj = project();
  const broken = '{ "mcpServers": { "acme": ';
  writeFileSync(join(proj, ".mcp.json"), broken);
  const r = await runCli(["init", "--mcp", "--remote", "--no-rules"], { cwd: proj });
  assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(join(proj, ".mcp.json"), "utf8"), broken);
  assert.match(r.err + r.out, /isn't valid JSON/);
  assert.equal(readJson(join(proj, ".cursor", "mcp.json")).mcpServers?.brandrail?.headers?.Authorization, "Bearer ${env:BRANDRAIL_KEY}");
});

async function brandKitApi() {
  return fakeApi((req) => {
    if (req.method === "GET" && req.url === "/api/v1/brand-kit") {
      return {
        json: {
          org: "Acme",
          config: {
            org: "acme",
            tokenVersion: "1",
            tokens: { color: { acme: { brand: { $type: "color", $value: "#a1a1a1" } } } },
            // A server reply must not choose where files go on this machine.
            tokensCss: "../../evil.css",
          },
        },
      };
    }
    return { status: 404, json: { error: "not found" } };
  });
}

test("connect --remote with an env key writes placeholders, ignores a server tokensCss and saves nothing", async (t) => {
  const api = await brandKitApi();
  t.after(() => api.close());
  const root = tempDir("br-case-");
  const proj = join(root, "a", "proj");
  mkdirSync(join(proj, "src"), { recursive: true });
  const home = tempDir("br-home-");
  const r = await runCli(["connect", "--remote", "--no-browser", "--no-install"], { cwd: proj, home, env: { BRANDRAIL_KEY: KEY, BRANDRAIL_API_URL: api.url } });
  assert.equal(r.code, 0, r.err);
  assertRemotePlaceholders(proj);
  assertKeyNowhere(proj);
  assertKeyNowhere(join(home, "cfg"));
  assert.equal(existsSync(join(home, "cfg", "credentials.json")), false, "env keys are never saved");
  const kitCalls = api.seen.filter((s) => s.method === "GET" && s.url === "/api/v1/brand-kit");
  assert.equal(kitCalls.length, 1);
  assert.equal(kitCalls[0]!.auth, `Bearer ${KEY}`);
  assert.ok(existsSync(join(proj, "src", "brandrail.tokens.css")), "the tokens file stays at the project's own path");
  assert.deepEqual(walkFiles(root).filter((f) => !f.startsWith(proj + sep)), [], "nothing written outside the project");
  assert.equal(readJson(join(proj, "brandrail.config.json")).hasOwnProperty("tokensCss"), false);
});

test("connect (local mode) with an env key writes the stdio server and never the key", async (t) => {
  const api = await brandKitApi();
  t.after(() => api.close());
  const proj = project();
  const home = tempDir("br-home-");
  const r = await runCli(["connect", "--no-browser", "--no-install"], { cwd: proj, home, env: { BRANDRAIL_KEY: KEY, BRANDRAIL_API_URL: api.url } });
  assert.equal(r.code, 0, r.err);
  assertLocalEntries(proj);
  assertKeyNowhere(proj);
  assertKeyNowhere(home);
});
