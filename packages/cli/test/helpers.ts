// Shared helpers for the CLI tests. Not a test file itself (the glob is test/*.test.ts).
// Every helper stays on this machine: the CLI runs in a temp project with a temp HOME, config and cache dir, and the
// API URL defaults to an unreachable loopback port, so no test can ever reach the hosted Brandrail.
import { spawn } from "node:child_process";
import { lstatSync, mkdtempSync, readdirSync, realpathSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The CLI entry point. Never import it: it runs main() and calls process.exit at import. Spawn it instead. */
export const CLI = fileURLToPath(new URL("../src/index.ts", import.meta.url));

/** A fresh, empty temp folder (real path, so macOS /var → /private/var doesn't confuse path checks). */
export function tempDir(prefix: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

export interface CliResult {
  code: number | null;
  out: string;
  err: string;
}

/**
 * Runs the real CLI asynchronously (an in-process fakeApi can only answer while the event loop is free).
 * The environment is built from scratch: a real BRANDRAIL_KEY on the developer's machine never leaks in.
 */
export function runCli(args: string[], opts: { cwd: string; env?: Record<string, string>; home?: string }): Promise<CliResult> {
  const home = opts.home ?? tempDir("br-home-");
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    BRANDRAIL_CONFIG_DIR: join(home, "cfg"),
    XDG_CACHE_HOME: join(home, "cache"),
    NO_COLOR: "1",
    BRANDRAIL_API_URL: "http://127.0.0.1:9",
    ...opts.env,
  };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--no-warnings", CLI, ...args], { cwd: opts.cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), 20_000);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    });
  });
}

export interface SeenRequest {
  method: string;
  url: string;
  auth?: string;
  body: string;
}

/** A fake Brandrail API on 127.0.0.1:<random>. Records every request in `seen`. */
export async function fakeApi(handle: (req: SeenRequest) => { status?: number; json: unknown }) {
  const seen: SeenRequest[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (d: string) => (body += d));
    req.on("end", () => {
      const r: SeenRequest = { method: req.method ?? "", url: req.url ?? "", auth: req.headers.authorization, body };
      seen.push(r);
      const out = handle(r);
      res.writeHead(out.status ?? 200, { "content-type": "application/json" }).end(JSON.stringify(out.json));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    close: () =>
      new Promise<void>((ok) => {
        server.close(() => ok());
        server.closeAllConnections();
      }),
  };
}

/** Every file under dir, recursively. Symlinks are listed but never followed. */
export function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isDirectory()) out.push(...walkFiles(p));
    else out.push(p);
  }
  return out;
}
