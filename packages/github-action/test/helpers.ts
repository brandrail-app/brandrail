// Shared helpers for the Action tests. Not a test file itself (the glob is test/*.test.ts).
// The tests run the committed bundle (what customers run) in a temp folder with an environment built from scratch:
// on a CI runner GITHUB_OUTPUT, GITHUB_EVENT_PATH, GITHUB_TOKEN and friends are set, and inheriting them would write
// into the real job. Both API URLs default to a closed loopback port, so a case that forgets its fake server can never
// reach GitHub or the hosted Brandrail.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The committed Action bundle. Never import it: it runs at import and calls process.exit. Spawn it instead. */
export const ACTION = fileURLToPath(new URL("../dist/index.mjs", import.meta.url));

/** A fresh, empty temp folder (real path, so macOS /var → /private/var doesn't confuse git). Remove it with rmSync. */
export function tempDir(prefix: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

export interface ActionResult {
  code: number | null;
  stdout: string;
  stderr: string;
  /** What the Action wrote to GITHUB_OUTPUT. */
  output: string;
  /** What the Action wrote to GITHUB_STEP_SUMMARY. */
  summary: string;
}

/**
 * Runs dist/index.mjs asynchronously (an in-process fakeServer can only answer while the event loop is free) in `cwd`.
 * The env is built from scratch; `env` adds the case's inputs (BR_*) and GitHub variables on top.
 */
export async function runAction(opts: { cwd: string; env?: Record<string, string> }): Promise<ActionResult> {
  const scratch = tempDir("br-action-run-");
  const outputFile = join(scratch, "output.txt");
  const summaryFile = join(scratch, "summary.md");
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: join(scratch, "home"),
    GIT_CEILING_DIRECTORIES: dirname(opts.cwd),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GITHUB_API_URL: "http://127.0.0.1:9",
    BR_API_URL: "http://127.0.0.1:9",
    GITHUB_OUTPUT: outputFile,
    GITHUB_STEP_SUMMARY: summaryFile,
    ...opts.env,
  };
  try {
    const { code, stdout, stderr } = await new Promise<{ code: number | null; stdout: string; stderr: string }>((ok, fail) => {
      const child = spawn(process.execPath, ["--no-warnings", ACTION], { cwd: opts.cwd, env, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
      child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
      const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
      child.on("error", (e) => {
        clearTimeout(timer);
        fail(e);
      });
      child.on("close", (c) => {
        clearTimeout(timer);
        ok({ code: c, stdout, stderr });
      });
    });
    const read = (f: string) => (existsSync(f) ? readFileSync(f, "utf8") : "");
    return { code, stdout, stderr, output: read(outputFile), summary: read(summaryFile) };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export interface SeenRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface FakeReply {
  status?: number;
  json?: unknown;
}

/**
 * A fake server on 127.0.0.1:<random> that stands in for both the Brandrail API and the GitHub API (point BR_API_URL
 * and GITHUB_API_URL at `url`). Records every request in `requests`.
 */
export async function fakeServer(handle: (req: SeenRequest) => FakeReply = () => ({ json: {} })) {
  const requests: SeenRequest[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (d: string) => (body += d));
    req.on("end", () => {
      const r: SeenRequest = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body };
      requests.push(r);
      const out = handle(r);
      res.writeHead(out.status ?? 200, { "content-type": "application/json" }).end(JSON.stringify(out.json ?? {}));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((ok) => {
        server.close(() => ok());
        server.closeAllConnections();
      }),
  };
}
