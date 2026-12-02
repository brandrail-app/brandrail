// SEC-05: the JSON Schema editors fetch for brandrail.config.json must match the TypeScript types, and it must live on a domain
// Brandrail owns. Configs written by older CLIs point at the legacy URL; connect and GitHub App sync move them to the new one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { CONFIG_SCHEMA_URL, LEGACY_CONFIG_SCHEMA_URLS, configSchema } from "../src/config-schema.ts";
import { starterConfig } from "../src/defaults.ts";
import { mergeProjectConfig } from "../src/project.ts";
import type { BrandrailConfig } from "../src/types.ts";

const typesPath = new URL("../src/types.ts", import.meta.url);
const source = ts.createSourceFile("types.ts", readFileSync(typesPath, "utf8"), ts.ScriptTarget.Latest, true);

type Schema = {
  $schema: string;
  $id: string;
  properties: Record<string, unknown>;
  required: readonly string[];
  definitions: Record<string, { properties?: Record<string, unknown>; required?: readonly string[]; enum?: readonly string[] }>;
};
const schema = configSchema as unknown as Schema;

function propName(name: ts.PropertyName): string {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  throw new Error(`unexpected property name ${name.getText(source)}`);
}

/** Member names of an interface in types.ts, and which of them are required. */
function members(name: string): { all: string[]; required: string[] } {
  const decl = source.statements.find((s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === name);
  assert.ok(decl, `interface ${name} not found in types.ts`);
  const props = decl.members.filter(ts.isPropertySignature);
  return {
    all: props.map((p) => propName(p.name)).sort(),
    required: props.filter((p) => !p.questionToken).map((p) => propName(p.name)).sort(),
  };
}

/** The string literals a type alias in types.ts resolves to, following other aliases in the same file. */
function literals(name: string): string[] {
  const decl = source.statements.find((s): s is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(s) && s.name.text === name);
  assert.ok(decl, `type ${name} not found in types.ts`);
  const out: string[] = [];
  const walk = (node: ts.TypeNode): void => {
    if (ts.isUnionTypeNode(node)) node.types.forEach(walk);
    else if (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) out.push(node.literal.text);
    else if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) out.push(...literals(node.typeName.text));
    else throw new Error(`unexpected type in ${name}: ${node.getText(source)}`);
  };
  walk(decl.type);
  return out.sort();
}

const sorted = (xs: readonly string[] | undefined) => [...(xs ?? [])].sort();

test("the schema URL is on brandrail.com.au", () => {
  assert.equal(CONFIG_SCHEMA_URL, "https://www.brandrail.com.au/schema/config.json");
  assert.equal(schema.$id, CONFIG_SCHEMA_URL);
  assert.equal(starterConfig.$schema, CONFIG_SCHEMA_URL);
  assert.equal(schema.$schema, "http://json-schema.org/draft-07/schema#");
  assert.ok(!LEGACY_CONFIG_SCHEMA_URLS.includes(CONFIG_SCHEMA_URL as never));
});

test("schema properties match BrandrailConfig", () => {
  const m = members("BrandrailConfig");
  assert.deepEqual(Object.keys(schema.properties).sort(), m.all);
  assert.deepEqual(sorted(schema.required), m.required);
  assert.deepEqual(m.required, ["tokens"]);
});

test("schema definitions match the member types", () => {
  for (const name of ["ComponentEntry", "FrameworkUsage", "PropSpec", "EventSpec"]) {
    const def = schema.definitions[name];
    assert.ok(def?.properties, `definitions.${name} is missing`);
    const m = members(name);
    assert.deepEqual(Object.keys(def.properties).sort(), m.all, `${name} properties`);
    assert.deepEqual(sorted(def.required), m.required, `${name} required`);
  }
});

test("enums match the union types", () => {
  assert.deepEqual(sorted(schema.definitions.Framework?.enum), literals("Framework"));
  assert.deepEqual(sorted(schema.definitions.RuleSetting?.enum), ["error", "info", "off", "warning"]);
  assert.deepEqual(sorted(schema.definitions.RuleSetting?.enum), literals("RuleSetting"));
});

test("every starterConfig key is a schema property", () => {
  for (const key of Object.keys(starterConfig)) assert.ok(key in schema.properties, `${key} is not in the schema`);
});

test("the schema round-trips through JSON", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(configSchema)), configSchema);
});

test("every $ref points at an existing definition", () => {
  const refs: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "$ref" && typeof x === "string") refs.push(x);
        else walk(x);
      }
    }
  };
  walk(configSchema);
  assert.ok(refs.length > 0);
  for (const ref of refs) {
    const match = /^#\/definitions\/(.+)$/.exec(ref);
    assert.ok(match, `${ref} is not a local definitions ref`);
    assert.ok(match[1]! in schema.definitions, `${ref} has no definition`);
  }
});

test("mergeProjectConfig moves the legacy URL to the new one", () => {
  const prev: BrandrailConfig = { ...starterConfig, $schema: LEGACY_CONFIG_SCHEMA_URLS[0], rules: { "img-alt": "off" }, framework: "vue" };
  const kit: BrandrailConfig = { tokens: starterConfig.tokens, tokenVersion: "2.0.0" };
  const m = mergeProjectConfig(prev, kit);
  assert.equal(m.$schema, CONFIG_SCHEMA_URL);
  assert.equal(m.tokenVersion, "2.0.0");
  assert.equal(m.rules!["img-alt"], "off");
  assert.equal(m.framework, "vue");
  // A kit carrying the legacy URL (no previous config) is moved too.
  assert.equal(mergeProjectConfig(undefined, { ...kit, $schema: LEGACY_CONFIG_SCHEMA_URLS[0] }).$schema, CONFIG_SCHEMA_URL);
});

test("mergeProjectConfig keeps a custom $schema", () => {
  const custom = "https://example.com/my-schema.json";
  const m = mergeProjectConfig({ ...starterConfig, $schema: custom }, { tokens: starterConfig.tokens });
  assert.equal(m.$schema, custom);
  assert.equal(mergeProjectConfig(undefined, { tokens: {}, $schema: custom }).$schema, custom);
});

test("mergeProjectConfig keeps a missing $schema missing", () => {
  const { $schema: _drop, ...noSchema } = starterConfig;
  const m = mergeProjectConfig(noSchema, { tokens: starterConfig.tokens, tokenVersion: "2.0.0" });
  assert.ok(!("$schema" in m));
  assert.ok(!("$schema" in mergeProjectConfig(undefined, { tokens: {} })));
});
