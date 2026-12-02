import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { check, starterConfig } from "@brandrail/engine";
import { uploadReport } from "../src/api.ts";
import { CLI, fakeApi, tempDir } from "./helpers.ts";

// `brandrail mcp` runs the MCP server on the developer's machine. Code is checked locally; with --report only scores
// and rule ids are uploaded (never the code), with the same key that fetched the Brand Kit. The Brand Kit cache is
// per key, so a second key on the same machine never sees the first key's kit.

const KEY_A = "br_test_key_a";
const KEY_B = "br_test_key_b";
const OFF_PALETTE = 'export const A = () => <div style={{ color: "#123456" }}>x</div>;\n';
const posixOnly = { skip: process.platform === "win32" && "POSIX permissions" };

type Violation = Record<string, unknown>;
type Upload = { source: string; report: { violations: Violation[] } };

async function acmeApi() {
  return fakeApi((req) => {
    if (req.method === "GET" && req.url === "/api/v1/brand-kit") {
      return { json: { org: "Acme", config: { org: "acme", tokenVersion: "1", tokens: { color: { acme: { brand: { $type: "color", $value: "#a1a1a1" } } } } } } };
    }
    if (req.method === "POST" && req.url === "/api/v1/scans") return { json: { scanId: "s1" } };
    return { status: 404, json: { error: "not found" } };
  });
}

/** Starts `brandrail mcp` over stdio with only these env vars (never the developer's own environment). */
async function localMcp(opts: { key: string; apiUrl: string; home: string; report: boolean }) {
  const cwd = tempDir("br-proj-");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--no-warnings", CLI, "mcp", ...(opts.report ? ["--report"] : [])],
    cwd,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: opts.home,
      BRANDRAIL_KEY: opts.key,
      BRANDRAIL_API_URL: opts.apiUrl,
      XDG_CACHE_HOME: join(opts.home, "cache"),
      BRANDRAIL_CONFIG_DIR: join(opts.home, "cfg"),
      NO_COLOR: "1",
    },
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (d: Buffer) => (stderr += d.toString()));
  const client = new Client({ name: "brandrail-test", version: "0.0.0" });
  await client.connect(transport);
  const text = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return (r.content as Array<{ text: string }>).map((x) => x.text).join("\n");
  };
  return { client, text, stderr: () => stderr, close: () => client.close() };
}

test("with --report, validate_snippet uploads scores without snippets, using the same key", async (t) => {
  const api = await acmeApi();
  const mcp = await localMcp({ key: KEY_A, apiUrl: api.url, home: tempDir("br-home-"), report: true });
  t.after(async () => { await mcp.close(); await api.close(); });
  const out = await mcp.text("validate_snippet", { code: OFF_PALETTE, filename: "Widget.tsx" });
  assert.match(out, /#123456 is not in the Brand Kit/, mcp.stderr());
  const posts = api.seen.filter((s) => s.method === "POST" && s.url === "/api/v1/scans");
  assert.equal(posts.length, 1, "record is awaited, so the upload is done when the tool answers");
  const body = JSON.parse(posts[0]!.body) as Upload;
  assert.equal(body.source, "mcp");
  assert.ok(body.report.violations.length > 0);
  for (const v of body.report.violations) {
    assert.equal(Object.hasOwn(v, "snippet"), false, "no code leaves the machine");
    assert.equal(typeof v.ruleId, "string");
    assert.equal(typeof v.line, "number");
  }
  const gets = api.seen.filter((s) => s.method === "GET" && s.url === "/api/v1/brand-kit");
  assert.equal(gets.length, 1);
  for (const s of [...gets, ...posts]) assert.equal(s.auth, `Bearer ${KEY_A}`);
});

test("without --report nothing is uploaded", async (t) => {
  const api = await acmeApi();
  const mcp = await localMcp({ key: KEY_A, apiUrl: api.url, home: tempDir("br-home-"), report: false });
  t.after(async () => { await mcp.close(); await api.close(); });
  const out = await mcp.text("validate_snippet", { code: OFF_PALETTE });
  assert.match(out, /Brand score/);
  assert.equal(api.seen.filter((s) => s.method === "POST").length, 0);
  assert.equal(api.seen.filter((s) => s.method === "GET").length, 1);
});

test("the Brand Kit cache is per key, and private to this user", async (t) => {
  const home = tempDir("br-home-");
  const api = await acmeApi();
  const first = await localMcp({ key: KEY_A, apiUrl: api.url, home, report: false });
  assert.match(await first.text("get_guidelines"), /Acme/);
  await first.close();
  await api.close();

  const dir = join(home, "cache", "brandrail");
  const files = readdirSync(dir).filter((f) => f.startsWith("brand-kit-"));
  assert.equal(files.length, 1);
  if (!posixOnly.skip) {
    assert.equal(statSync(join(dir, files[0]!)).mode & 0o777, 0o600);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
  }

  // The API is gone now. Key A falls back to its own cached kit; key B has no cache and gets the starter.
  const again = await localMcp({ key: KEY_A, apiUrl: api.url, home, report: false });
  t.after(() => again.close());
  assert.match(await again.text("get_guidelines"), /Acme/);

  const other = await localMcp({ key: KEY_B, apiUrl: api.url, home, report: false });
  t.after(() => other.close());
  for (const [tool, args] of [
    ["get_guidelines", {}],
    ["get_design_tokens", {}],
    ["find_component", { intent: "button" }],
    ["validate_snippet", { code: OFF_PALETTE }],
  ] as const) {
    assert.doesNotMatch(await other.text(tool, args), /acme|#a1a1a1/i, `${tool} showed key A's cached kit to key B`);
  }
  assert.ok(existsSync(dir));
});

test("uploadReport drops snippets unless uploadSnippets is set, and sends the key", async (t) => {
  const api = await acmeApi();
  t.after(() => api.close());
  const saved = process.env.BRANDRAIL_API_URL;
  process.env.BRANDRAIL_API_URL = api.url;
  try {
    const report = check([{ path: "Widget.tsx", content: OFF_PALETTE }], starterConfig);
    assert.ok(report.violations.some((v) => Object.hasOwn(v, "snippet")), "the fixture has snippets to strip");
    const target = { kind: "repo" as const, name: "acme/web", location: "acme/web" };
    await uploadReport(KEY_A, { source: "cli", target, report });
    await uploadReport(KEY_A, { source: "cli", target, report, uploadSnippets: true });
    const [stripped, kept] = api.seen.map((s) => JSON.parse(s.body) as Upload);
    assert.ok(stripped!.report.violations.every((v) => !Object.hasOwn(v, "snippet")));
    assert.ok(kept!.report.violations.some((v) => Object.hasOwn(v, "snippet")));
    assert.ok(api.seen.every((s) => s.auth === `Bearer ${KEY_A}`));
    assert.ok(report.violations.some((v) => Object.hasOwn(v, "snippet")), "the caller's report isn't changed");
  } finally {
    if (saved === undefined) delete process.env.BRANDRAIL_API_URL;
    else process.env.BRANDRAIL_API_URL = saved;
  }
});
