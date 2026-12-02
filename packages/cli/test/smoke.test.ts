import { test } from "node:test";
import assert from "node:assert/strict";
import { runCli, tempDir } from "./helpers.ts";

test("the CLI runs from source and prints its version", async () => {
  const r = await runCli(["--version"], { cwd: tempDir("br-proj-") });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out.trim(), /\d+\.\d+\.\d+/);
});
