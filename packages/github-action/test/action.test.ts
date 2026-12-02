// Black-box tests of the GitHub Action: they run the committed dist/index.mjs (what customers run) in a temp project
// with an environment built from scratch and loopback fake servers for GitHub and Brandrail. Engine only, no kit, so
// they pass in the public repo.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { COMMENT_MARKER, starterConfig } from "@brandrail/engine";
import { fakeServer, runAction, tempDir, type SeenRequest } from "./helpers.ts";

const KEY = "br_test_dummy_key";
const TOKEN = "test-token";
const REPO = "acme/web";
const PR = 7;
const OFF_PALETTE = 'export const Banner = () => <div style={{ color: "#123456" }}>Acme</div>;\n';
const CLEAN = 'export const Footer = () => <footer>Acme</footer>;\n';

type Violation = Record<string, unknown>;
type Upload = { source: string; threshold?: number; report: { violations: Violation[] } };

/** A temp project with the starter config and one off-palette component. */
function project(opts: { config?: boolean } = {}): string {
  const dir = tempDir("br-action-");
  if (opts.config !== false) writeFileSync(join(dir, "brandrail.config.json"), JSON.stringify(starterConfig, null, 2));
  writeFileSync(join(dir, "Banner.tsx"), OFF_PALETTE);
  return dir;
}

/** A pull_request event file (outside the project, so it isn't scanned). */
function prEvent(dir: string, sha = "0000000000000000000000000000000000000001"): string {
  const p = join(dirname(dir), `${dir.split("/").pop()}-event.json`);
  writeFileSync(p, JSON.stringify({ pull_request: { number: PR, title: "Acme change", head: { sha, ref: "feature" }, base: { ref: "main", sha } } }));
  return p;
}

/** Env for a PR run that talks to `server` for GitHub. */
function prEnv(dir: string, server: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    GITHUB_EVENT_PATH: prEvent(dir),
    GITHUB_REPOSITORY: REPO,
    GITHUB_API_URL: server,
    BR_GITHUB_TOKEN: TOKEN,
    BR_CHANGED_ONLY: "false",
    ...extra,
  };
}

function cleanup(dir: string) {
  rmSync(dir, { recursive: true, force: true });
  rmSync(`${dir}-event.json`, { force: true });
}

function git(cwd: string, args: string[]) {
  execFileSync("git", ["-c", "user.name=Acme", "-c", "user.email=dev@acme.example", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    stdio: "ignore",
    env: { PATH: process.env.PATH ?? "", HOME: cwd, GIT_CONFIG_NOSYSTEM: "1", GIT_CEILING_DIRECTORIES: dirname(cwd) },
  });
}

/** A GitHub API fake: the comment list returns `existing` (or `listStatus`), creates and updates answer 201/200. */
function github(existing: unknown[], listStatus = 200) {
  return (r: SeenRequest) => {
    if (r.method === "GET" && r.url.startsWith(`/repos/${REPO}/issues/${PR}/comments`)) return { status: listStatus, json: listStatus === 200 ? existing : { message: "Forbidden" } };
    if (r.method === "POST") return { status: 201, json: { id: 99 } };
    if (r.method === "PATCH") return { status: 200, json: { id: 42 } };
    return { status: 404, json: { message: "Not Found" } };
  };
}

const scoreLine = (output: string) => output.match(/^score=(\d+)$/m)?.[1];

test("no config and no api-key exits 2 and says how to fix it", async () => {
  const dir = project({ config: false });
  try {
    const r = await runAction({ cwd: dir });
    assert.equal(r.code, 2);
    assert.match(r.stdout, /::error::Brandrail: No brandrail\.config\.json and no api-key/);
    assert.doesNotMatch(r.output, /score=/);
  } finally {
    cleanup(dir);
  }
});

test("advisory run (empty fail-below) exits 0 and writes annotations, outputs and the step summary", async () => {
  const dir = project();
  try {
    const r = await runAction({ cwd: dir, env: { BR_FAIL_BELOW: "" } });
    assert.equal(r.code, 0, r.stdout);
    assert.match(r.stdout, /^::error file=Banner\.tsx,line=1,/m);
    assert.match(r.stdout, /Brand score \d+\/100/);
    assert.match(r.output, /^score=\d+$/m);
    assert.match(r.output, /^errors=[1-9]\d*$/m);
    assert.ok(r.summary.includes(COMMENT_MARKER), "the summary is the markdown report");
    assert.match(r.summary, /Brand score: \*\*\d+\*\*\/100/);
    assert.doesNotMatch(r.stdout, /below the threshold/);
  } finally {
    cleanup(dir);
  }
});

test("fail-below 100 with a lower score exits 1 with the threshold error", async () => {
  const dir = project();
  try {
    const r = await runAction({ cwd: dir, env: { BR_FAIL_BELOW: "100" } });
    assert.equal(r.code, 1, r.stdout);
    const score = scoreLine(r.output);
    assert.ok(score && Number(score) < 100);
    assert.ok(r.stdout.includes(`::error::Brand score ${score} is below the threshold of 100.`), r.stdout);
  } finally {
    cleanup(dir);
  }
});

test("fail-below 0 never fails the gate", async () => {
  const dir = project();
  try {
    const r = await runAction({ cwd: dir, env: { BR_FAIL_BELOW: "0" } });
    assert.equal(r.code, 0, r.stdout);
    assert.doesNotMatch(r.stdout, /below the threshold/);
  } finally {
    cleanup(dir);
  }
});

for (const value of ["abc", "80%"]) {
  test(`fail-below isn't a number: ${value} fails the step`, async () => {
    const dir = project();
    const server = await fakeServer(github([]));
    try {
      const r = await runAction({ cwd: dir, env: { ...prEnv(dir, server.url), BR_API_KEY: KEY, BR_API_URL: server.url, BR_FAIL_BELOW: value } });
      assert.equal(r.code, 2, r.stdout);
      assert.match(r.stdout, /::error::Brandrail: fail-below must be a number/);
      assert.ok(r.stdout.includes(JSON.stringify(value)), "the error quotes the value it got");
      assert.equal(server.requests.length, 0, "nothing is uploaded or commented");
      assert.doesNotMatch(r.output, /^score=/m);
    } finally {
      await server.close();
      cleanup(dir);
    }
  });
}

/** A git repo whose first commit has an off-palette Old.tsx and a clean Widget.tsx; the second commit makes Widget.tsx off-palette. */
function twoCommitRepo(): string {
  const dir = tempDir("br-action-git-");
  writeFileSync(join(dir, "brandrail.config.json"), JSON.stringify(starterConfig, null, 2));
  writeFileSync(join(dir, "Old.tsx"), OFF_PALETTE);
  writeFileSync(join(dir, "Widget.tsx"), CLEAN);
  git(dir, ["init", "-q"]);
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "base"]);
  writeFileSync(join(dir, "Widget.tsx"), CLEAN + OFF_PALETTE);
  git(dir, ["commit", "-q", "-am", "change"]);
  return dir;
}

test("changed-only on a PR reports only lines the PR changed", async () => {
  const dir = twoCommitRepo();
  try {
    const r = await runAction({ cwd: dir, env: { GITHUB_EVENT_PATH: prEvent(dir), BR_COMMENT: "false" } });
    assert.equal(r.code, 0, r.stdout);
    assert.match(r.stdout, /^::error file=Widget\.tsx,line=2,/m);
    assert.doesNotMatch(r.stdout, /file=Old\.tsx/);
    assert.doesNotMatch(r.stdout, /couldn't read the PR diff/);
  } finally {
    cleanup(dir);
  }
});

test("changed-only false reports unchanged lines too", async () => {
  const dir = twoCommitRepo();
  try {
    const r = await runAction({ cwd: dir, env: { GITHUB_EVENT_PATH: prEvent(dir), BR_COMMENT: "false", BR_CHANGED_ONLY: "false" } });
    assert.equal(r.code, 0, r.stdout);
    assert.match(r.stdout, /^::error file=Widget\.tsx,line=2,/m);
    assert.match(r.stdout, /^::error file=Old\.tsx,line=1,/m);
  } finally {
    cleanup(dir);
  }
});

test("changed-only with no git history warns and checks all files", async () => {
  const dir = project();
  try {
    const r = await runAction({ cwd: dir, env: { GITHUB_EVENT_PATH: prEvent(dir), BR_COMMENT: "false" } });
    assert.equal(r.code, 0, r.stdout);
    assert.ok(r.stdout.includes("::warning::Brandrail couldn't read the PR diff; checking all files."), r.stdout);
    assert.match(r.stdout, /^::error file=Banner\.tsx,line=1,/m);
  } finally {
    cleanup(dir);
  }
});

test("comment: no earlier comment creates one with POST", async () => {
  const dir = project();
  const server = await fakeServer(github([]));
  try {
    const r = await runAction({ cwd: dir, env: prEnv(dir, server.url) });
    assert.equal(r.code, 0, r.stdout);
    const writes = server.requests.filter((q) => q.method !== "GET");
    assert.equal(writes.length, 1);
    assert.equal(writes[0]!.method, "POST");
    assert.equal(writes[0]!.url, `/repos/${REPO}/issues/${PR}/comments`);
    assert.equal(writes[0]!.headers.authorization, `Bearer ${TOKEN}`);
    assert.ok((JSON.parse(writes[0]!.body) as { body: string }).body.includes(COMMENT_MARKER));
  } finally {
    await server.close();
    cleanup(dir);
  }
});

test("comment: our earlier comment from a Bot is updated with PATCH", async () => {
  const dir = project();
  const server = await fakeServer(github([{ id: 42, body: `${COMMENT_MARKER}\nold`, user: { type: "Bot" }, author_association: "NONE" }]));
  try {
    const r = await runAction({ cwd: dir, env: prEnv(dir, server.url) });
    assert.equal(r.code, 0, r.stdout);
    const writes = server.requests.filter((q) => q.method !== "GET");
    assert.deepEqual(writes.map((q) => [q.method, q.url]), [["PATCH", `/repos/${REPO}/issues/comments/42`]]);
  } finally {
    await server.close();
    cleanup(dir);
  }
});

test("comment: our earlier comment from a MEMBER is updated with PATCH", async () => {
  const dir = project();
  const server = await fakeServer(github([{ id: 42, body: `${COMMENT_MARKER}\nold`, user: { type: "User" }, author_association: "MEMBER" }]));
  try {
    const r = await runAction({ cwd: dir, env: prEnv(dir, server.url) });
    assert.equal(r.code, 0, r.stdout);
    const writes = server.requests.filter((q) => q.method !== "GET");
    assert.deepEqual(writes.map((q) => [q.method, q.url]), [["PATCH", `/repos/${REPO}/issues/comments/42`]]);
  } finally {
    await server.close();
    cleanup(dir);
  }
});

test("comment: a marker pasted by a non-member PR author is never updated (a new comment is posted)", async () => {
  const dir = project();
  const server = await fakeServer(github([{ id: 42, body: `${COMMENT_MARKER}\nfake`, user: { type: "User" }, author_association: "NONE" }]));
  try {
    const r = await runAction({ cwd: dir, env: prEnv(dir, server.url) });
    assert.equal(r.code, 0, r.stdout);
    assert.equal(server.requests.filter((q) => q.method === "PATCH").length, 0);
    const posts = server.requests.filter((q) => q.method === "POST");
    assert.deepEqual(posts.map((q) => q.url), [`/repos/${REPO}/issues/${PR}/comments`]);
  } finally {
    await server.close();
    cleanup(dir);
  }
});

test("comment false sends no GitHub request", async () => {
  const dir = project();
  const server = await fakeServer(github([]));
  try {
    const r = await runAction({ cwd: dir, env: prEnv(dir, server.url, { BR_COMMENT: "false" }) });
    assert.equal(r.code, 0, r.stdout);
    assert.equal(server.requests.length, 0);
  } finally {
    await server.close();
    cleanup(dir);
  }
});

test("comment: a 403 from GitHub is a warning and doesn't change the gate result", async () => {
  const dir = project();
  const server = await fakeServer(github([], 403));
  try {
    const advisory = await runAction({ cwd: dir, env: prEnv(dir, server.url) });
    assert.equal(advisory.code, 0, advisory.stdout);
    assert.match(advisory.stdout, /::warning::Brandrail couldn't comment on the PR/);
    const gated = await runAction({ cwd: dir, env: prEnv(dir, server.url, { BR_FAIL_BELOW: "100" }) });
    assert.equal(gated.code, 1, gated.stdout);
    assert.match(gated.stdout, /::warning::Brandrail couldn't comment on the PR/);
  } finally {
    await server.close();
    cleanup(dir);
  }
});

function brandrail(uploadStatus = 200) {
  return (r: SeenRequest) => {
    if (r.method === "GET" && r.url === "/api/v1/brand-kit") return { json: { org: "Acme", config: starterConfig } };
    if (r.method === "POST" && r.url === "/api/v1/scans") return uploadStatus === 200 ? { json: { scanId: "scan_1" } } : { status: uploadStatus, json: { error: "boom" } };
    return { status: 404, json: { error: "not found" } };
  };
}

test("upload: a key sends the report to /api/v1/scans with source ci and no snippets", async () => {
  const dir = project();
  const server = await fakeServer(brandrail());
  try {
    const r = await runAction({ cwd: dir, env: { BR_API_KEY: KEY, BR_API_URL: server.url, GITHUB_REPOSITORY: REPO } });
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const scans = server.requests.filter((q) => q.method === "POST" && q.url === "/api/v1/scans");
    assert.equal(scans.length, 1);
    assert.equal(scans[0]!.headers.authorization, `Bearer ${KEY}`);
    const body = JSON.parse(scans[0]!.body) as Upload;
    assert.equal(body.source, "ci");
    assert.ok(body.report.violations.length > 0);
    assert.ok(body.report.violations.every((v) => !Object.hasOwn(v, "snippet")), "no code leaves the runner");
  } finally {
    await server.close();
    cleanup(dir);
  }
});

test("upload-snippets true includes the offending line in the upload", async () => {
  const dir = project();
  const server = await fakeServer(brandrail());
  try {
    const r = await runAction({ cwd: dir, env: { BR_API_KEY: KEY, BR_API_URL: server.url, BR_UPLOAD_SNIPPETS: "true" } });
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const scan = server.requests.find((q) => q.method === "POST" && q.url === "/api/v1/scans");
    assert.ok(scan);
    const body = JSON.parse(scan.body) as Upload;
    assert.ok(body.report.violations.some((v) => Object.hasOwn(v, "snippet")));
  } finally {
    await server.close();
    cleanup(dir);
  }
});

test("upload: a 500 is a warning and the gate still applies", async () => {
  const dir = project();
  const server = await fakeServer(brandrail(500));
  try {
    const r = await runAction({ cwd: dir, env: { BR_API_KEY: KEY, BR_API_URL: server.url, BR_FAIL_BELOW: "100" } });
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /::warning::Brandrail upload failed/);
    assert.match(r.stdout, /::error::Brand score \d+ is below the threshold of 100\./);
  } finally {
    await server.close();
    cleanup(dir);
  }
});

test("no config file with a key uses the published Brand Kit", async () => {
  const dir = project({ config: false });
  const server = await fakeServer(brandrail());
  try {
    const r = await runAction({ cwd: dir, env: { BR_API_KEY: KEY, BR_API_URL: server.url } });
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const kit = server.requests.filter((q) => q.method === "GET" && q.url === "/api/v1/brand-kit");
    assert.equal(kit.length, 1);
    assert.equal(kit[0]!.headers.authorization, `Bearer ${KEY}`);
    assert.match(r.stdout, /^::error file=Banner\.tsx,line=1,/m, "the Brand Kit's palette is applied");
  } finally {
    await server.close();
    cleanup(dir);
  }
});

test("api-url over http off loopback is refused before any request", async () => {
  const dir = project({ config: false });
  const server = await fakeServer(github([]));
  try {
    const r = await runAction({ cwd: dir, env: { ...prEnv(dir, server.url), BR_API_KEY: KEY, BR_API_URL: "http://example.com" } });
    assert.equal(r.code, 2, r.stdout);
    assert.match(r.stdout, /::error::Brandrail: BRANDRAIL_API_URL must use https \(http only for localhost\)\./);
    assert.equal(server.requests.length, 0);
  } finally {
    await server.close();
    cleanup(dir);
  }
});
