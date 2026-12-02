import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { runCli, tempDir, walkFiles } from "./helpers.ts";

// `brandrail init` writes the tokens file only inside the project. A cloned repo's brandrail.config.json (or a flag
// pasted from somewhere) must not make it write anywhere else, such as over a dotfile in the home folder.
// Each case gets its own temp root: root/a/proj is the project and root/outside is where an escape would land,
// so even a regression only ever writes inside the temp root.

const REFUSED = "Won't write the tokens file";
const posixOnly = { skip: process.platform === "win32" && "symlinks need extra rights on Windows" };

function layout() {
  const root = tempDir("br-case-");
  const proj = join(root, "a", "proj");
  const outside = join(root, "outside");
  mkdirSync(join(proj, "src"), { recursive: true });
  mkdirSync(outside);
  return { root, proj, outside };
}

/** Files under root that aren't inside the project. */
const filesOutside = (root: string, proj: string) => walkFiles(root).filter((f) => !f.startsWith(proj + sep));

async function expectRefused(args: string[], prepare?: (l: ReturnType<typeof layout>) => void) {
  const l = layout();
  prepare?.(l);
  const before = filesOutside(l.root, l.proj).map((f) => [f, readFileSync(f, "utf8")]);
  const r = await runCli(["init", "--no-rules", ...args.map((a) => a.replace("{outside}", l.outside))], { cwd: l.proj });
  assert.equal(r.code, 2, `${args.join(" ")}\n${r.err}`);
  assert.ok((r.err + r.out).includes(REFUSED), r.err);
  const after = filesOutside(l.root, l.proj).map((f) => [f, readFileSync(f, "utf8")]);
  assert.deepEqual(after, before, "nothing written or changed outside the project");
  return l;
}

test("init refuses tokens paths that climb out of the project", async () => {
  await Promise.all([
    expectRefused(["--tokens-css", "../evil.css"]),
    expectRefused(["--tokens-css", "../../.bashrc"]),
    expectRefused(["--tokens-css", "src/../../x.css"]),
    expectRefused(["--tokens-css", join("..", "..", "outside", "evil.css")]),
  ]);
});

test("init refuses absolute paths, drive letters and files that aren't .css", async () => {
  await Promise.all([
    expectRefused(["--tokens-css", join("{outside}", "abs.css")]),
    expectRefused(["--tokens-css", "C:\\x.css"]),
    expectRefused(["--tokens-css", "tokens.txt"]),
  ]);
});

test("init refuses a tokensCss path from brandrail.config.json that leads out", async () => {
  await expectRefused([], ({ proj }) => {
    const config = { tokens: { color: { brand: { $type: "color", $value: "#a1a1a1" } } }, tokensCss: "../evil.css" };
    writeFileSync(join(proj, "brandrail.config.json"), JSON.stringify(config));
  });
});

test("init refuses to write through a folder link that leads out of the project", posixOnly, async () => {
  const l = await expectRefused(["--tokens-css", "linked/t.css"], ({ proj, outside }) => symlinkSync(outside, join(proj, "linked"), "dir"));
  assert.equal(existsSync(join(l.outside, "t.css")), false);
});

test("init refuses to write over a file link that points out of the project", posixOnly, async () => {
  const l = await expectRefused(["--tokens-css", "t.css"], ({ proj, outside }) => {
    writeFileSync(join(outside, "t.css"), "/* someone else's file */\n");
    symlinkSync(join(outside, "t.css"), join(proj, "t.css"), "file");
  });
  assert.equal(readFileSync(join(l.outside, "t.css"), "utf8"), "/* someone else's file */\n");
});

test("init writes the tokens file inside the project", async () => {
  const l = layout();
  const r = await runCli(["init", "--no-rules"], { cwd: l.proj });
  assert.equal(r.code, 0, r.err);
  const css = join(l.proj, "src", "brandrail.tokens.css");
  assert.ok(existsSync(css), relative(l.root, css));
  assert.match(readFileSync(css, "utf8"), /--[a-z]/);
  assert.deepEqual(filesOutside(l.root, l.proj), []);
});
