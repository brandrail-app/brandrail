import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LIBRARY_LABEL, starterConfig, type BrandrailConfig, type Report } from "@brandrail/engine";
import { createBrandrailMcp, type McpContext } from "../src/index.ts";

const SEVEN_TOOLS = [
  "get_guidelines",
  "get_design_tokens",
  "find_component",
  "get_component_docs",
  "get_template",
  "get_migration_map",
  "validate_snippet",
];

async function connect(ctx: McpContext) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createBrandrailMcp(ctx);
  await server.connect(serverSide);
  const client = new Client({ name: "brandrail-test", version: "0.0.0" });
  await client.connect(clientSide);
  return { client, server, close: async () => { await client.close(); await server.close(); } };
}

type CallResult = Awaited<ReturnType<Client["callTool"]>>;
const textOf = (r: CallResult) => (r.content as Array<{ text: string }>).map((x) => x.text).join("\n");

/** One org's Brand Kit: a unique colour at its own token path and one component from its own package. */
function orgConfig(slug: string, hex: string, component: string, intent: string): BrandrailConfig {
  return {
    ...starterConfig,
    tokenVersion: "1",
    tokens: { color: { [slug]: { brand: { $type: "color", $value: hex, $description: `${slug} brand colour` } } } },
    components: [{ name: component, importPath: `@${slug}/ui`, replaces: ["button"], aliases: [intent], description: `The ${slug} ${intent}` }],
  } as BrandrailConfig;
}

const OFF_PALETTE = 'export const A = () => <div style={{ color: "#123456" }}>x</div>;\n';
const CLEAN = "export const B = () => null;\n";

type Recorded = { report: Report; meta: { filename: string; project?: string } };
function spy() {
  const calls: Recorded[] = [];
  const record = async (report: Report, meta: { filename: string; project?: string }) => {
    calls.push({ report, meta });
  };
  return { calls, record };
}

const acme = () => ({ org: "Acme", config: orgConfig("acme", "#a1a1a1", "AcmeButton", "primary action"), published: true });
const globex = () => ({ org: "Globex", config: orgConfig("globex", "#b2b2b2", "GlobexCard", "content card"), published: true });

test("the MCP server lists exactly the seven Brandrail tools", async () => {
  const c = await connect({ org: "Acme", config: starterConfig, published: false });
  try {
    const { tools } = await c.client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [...SEVEN_TOOLS].sort());
  } finally {
    await c.close();
  }
});

test("get_guidelines answers in the framework asked for", async (t) => {
  const c = await connect(acme());
  t.after(() => c.close());
  const vue = textOf(await c.client.callTool({ name: "get_guidelines", arguments: { framework: "vue" } }));
  const react = textOf(await c.client.callTool({ name: "get_guidelines", arguments: {} }));
  assert.match(vue, /This is a Vue project/);
  assert.doesNotMatch(react, /This is a Vue project/);
  assert.match(react, /Acme/);
});

test("get_design_tokens filters by category and notes when no Brand Kit is published", async (t) => {
  const c = await connect(acme());
  const draft = await connect({ ...acme(), published: false });
  t.after(async () => { await c.close(); await draft.close(); });
  const colours = textOf(await c.client.callTool({ name: "get_design_tokens", arguments: { category: "color" } }));
  assert.match(colours, /color\.acme\.brand/);
  assert.match(colours, /var\(--color-acme-brand\)/);
  assert.match(colours, /#a1a1a1/);
  const spacing = textOf(await c.client.callTool({ name: "get_design_tokens", arguments: { category: "spacing" } }));
  assert.doesNotMatch(spacing, /color\.acme\.brand/);
  assert.match(spacing, /Allowed spacing/);
  assert.doesNotMatch(colours, /hasn't published a Brand Kit/);
  const note = textOf(await draft.client.callTool({ name: "get_design_tokens", arguments: {} }));
  assert.match(note, /hasn't published a Brand Kit yet/);
});

test("find_component returns the org's component, or lists what's available when nothing matches", async (t) => {
  const c = await connect(acme());
  t.after(() => c.close());
  const hit = textOf(await c.client.callTool({ name: "find_component", arguments: { intent: "button" } }));
  assert.match(hit, /### AcmeButton/);
  assert.match(hit, /from "@acme\/ui"/);
  const miss = textOf(await c.client.callTool({ name: "find_component", arguments: { intent: "zebra spreadsheet" } }));
  assert.match(miss, /No component matches "zebra spreadsheet"\. Available components: AcmeButton\./);
});

test("get_component_docs documents a known component and errors on an unknown one", async (t) => {
  const c = await connect(acme());
  t.after(() => c.close());
  const ok = await c.client.callTool({ name: "get_component_docs", arguments: { name: "AcmeButton" } });
  assert.notEqual(ok.isError, true);
  assert.match(textOf(ok), /### AcmeButton/);
  const bad = await c.client.callTool({ name: "get_component_docs", arguments: { name: "Nope" } });
  assert.equal(bad.isError, true);
  assert.match(textOf(bad), /No component called "Nope"\. Available: AcmeButton\./);
});

test("get_template lists the templates without a name and errors on an unknown one", async (t) => {
  const c = await connect(acme());
  t.after(() => c.close());
  const list = await c.client.callTool({ name: "get_template", arguments: {} });
  assert.notEqual(list.isError, true);
  assert.match(textOf(list), /^# Page templates/);
  const page = await c.client.callTool({ name: "get_template", arguments: { name: "list" } });
  assert.notEqual(page.isError, true);
  const bad = await c.client.callTool({ name: "get_template", arguments: { name: "qqqq" } });
  assert.equal(bad.isError, true);
  assert.match(textOf(bad), /No template matches "qqqq"/);
});

test("get_migration_map only maps the libraries asked for", async (t) => {
  const c = await connect(acme());
  t.after(() => c.close());
  const mui = textOf(await c.client.callTool({ name: "get_migration_map", arguments: { libraries: ["mui"] } }));
  assert.ok(mui.includes(LIBRARY_LABEL.mui));
  assert.ok(!mui.includes(LIBRARY_LABEL.bootstrap));
  assert.match(mui, /AcmeButton/);
  const all = textOf(await c.client.callTool({ name: "get_migration_map", arguments: {} }));
  assert.ok(all.includes(LIBRARY_LABEL.bootstrap));
});

test("validate_snippet prefers files over code, and needs one of them", async (t) => {
  const s = spy();
  const c = await connect({ ...acme(), record: s.record });
  t.after(() => c.close());
  const r = await c.client.callTool({ name: "validate_snippet", arguments: { files: [{ filename: "Clean.tsx", code: CLEAN }], code: OFF_PALETTE } });
  assert.match(textOf(r), /no violations in Clean\.tsx/);
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0]!.meta.filename, "Clean.tsx");
  const none = await c.client.callTool({ name: "validate_snippet", arguments: {} });
  assert.equal(none.isError, true);
  assert.match(textOf(none), /Pass `files` \(preferred\) or `code`\./);
  assert.equal(s.calls.length, 1, "nothing recorded without input");
});

test("validate_snippet treats an unknown extension as .tsx and records the full report", async (t) => {
  const s = spy();
  const c = await connect({ ...acme(), record: s.record });
  t.after(() => c.close());
  const r = await c.client.callTool({ name: "validate_snippet", arguments: { code: OFF_PALETTE, filename: "Widget.foo", project: "acme/web" } });
  assert.match(textOf(r), /#123456 is not in the Brand Kit/);
  assert.match(textOf(r), /color\.acme\.brand/);
  assert.equal(s.calls.length, 1, "record is awaited before the tool answers");
  assert.deepEqual(s.calls[0]!.meta, { filename: "Widget.foo.tsx", project: "acme/web" });
  // Stripping snippets is not this package's job: record gets the whole report and each caller strips it.
  const v = s.calls[0]!.report.violations[0]!;
  assert.ok("snippet" in v, "the engine's report keeps the snippet for the caller to drop");
});

test("validate_snippet refuses code over 100 000 characters", async (t) => {
  const c = await connect(acme());
  t.after(() => c.close());
  let message = "";
  try {
    const r = await c.client.callTool({ name: "validate_snippet", arguments: { code: "x".repeat(100_001) } });
    assert.equal(r.isError, true);
    message = textOf(r);
  } catch (e) {
    message = (e as Error).message;
  }
  assert.match(message, /100000|Too big/);
});

test("validate_snippet still answers when record fails, and works with no record at all", async (t) => {
  const failing = await connect({ ...acme(), record: async () => { throw new Error("storage down"); } });
  const plain = await connect(acme());
  t.after(async () => { await failing.close(); await plain.close(); });
  const a = await failing.client.callTool({ name: "validate_snippet", arguments: { code: OFF_PALETTE } });
  assert.notEqual(a.isError, true);
  assert.match(textOf(a), /Brand score/);
  const b = await plain.client.callTool({ name: "validate_snippet", arguments: { code: OFF_PALETTE } });
  assert.notEqual(b.isError, true);
  assert.match(textOf(b), /Brand score/);
});

test("two orgs served at once never see each other's data", async (t) => {
  const sa = spy();
  const sb = spy();
  const a = await connect({ ...acme(), record: sa.record });
  const b = await connect({ ...globex(), record: sb.record });
  t.after(async () => { await a.close(); await b.close(); });

  const calls = (intent: string, component: string): Array<[string, Record<string, unknown>]> => [
    ["get_guidelines", {}],
    ["get_guidelines", { framework: "vue" }],
    ["get_design_tokens", {}],
    ["get_design_tokens", { category: "color" }],
    ["find_component", { intent }],
    ["find_component", { intent: "zebra spreadsheet" }],
    ["get_component_docs", { name: component }],
    ["get_component_docs", { name: "Nope" }],
    ["get_template", {}],
    ["get_template", { name: "list" }],
    ["get_migration_map", {}],
    ["validate_snippet", { code: OFF_PALETTE }],
    ["validate_snippet", { files: [{ filename: "One.tsx", code: OFF_PALETTE }, { filename: "Two.tsx", code: CLEAN }] }],
  ];
  const forA = calls("primary action", "AcmeButton");
  const forB = calls("content card", "GlobexCard");
  // Alternate A and B so both servers are mid-call at the same time.
  const jobs: Array<Promise<{ org: "A" | "B"; tool: string; text: string }>> = [];
  for (let i = 0; i < forA.length; i++) {
    const [ta, argsA] = forA[i]!;
    const [tb, argsB] = forB[i]!;
    jobs.push(a.client.callTool({ name: ta, arguments: argsA }).then((r) => ({ org: "A" as const, tool: ta, text: textOf(r) })));
    jobs.push(b.client.callTool({ name: tb, arguments: argsB }).then((r) => ({ org: "B" as const, tool: tb, text: textOf(r) })));
  }
  const results = await Promise.all(jobs);
  assert.deepEqual(new Set(results.map((r) => r.tool)), new Set(SEVEN_TOOLS));

  const markersA = [/acme/i, /#a1a1a1/i];
  const markersB = [/globex/i, /#b2b2b2/i];
  for (const r of results) {
    const foreign = r.org === "A" ? markersB : markersA;
    for (const m of foreign) assert.doesNotMatch(r.text, m, `${r.org} ${r.tool} leaked the other org's data`);
  }
  assert.ok(results.some((r) => r.org === "A" && /AcmeButton/.test(r.text)));
  assert.ok(results.some((r) => r.org === "B" && /GlobexCard/.test(r.text)));

  assert.equal(sa.calls.length, 2);
  assert.equal(sb.calls.length, 2);
  for (const c of sa.calls) for (const m of markersB) assert.doesNotMatch(JSON.stringify(c.report), m);
  for (const c of sb.calls) for (const m of markersA) assert.doesNotMatch(JSON.stringify(c.report), m);
  assert.ok(sa.calls.some((c) => JSON.stringify(c.report).includes("color.acme.brand")));
  assert.ok(sb.calls.some((c) => JSON.stringify(c.report).includes("color.globex.brand")));
});
