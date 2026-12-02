import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { apiBase, DEFAULT_API, envKeyAllowed } from "../src/api.ts";
import { credentialsPath, removeCredential, resolveKey, saveCredential, storedCredential, type Credential } from "../src/credentials.ts";
import { tempDir } from "./helpers.ts";

// Keys are saved per Brandrail URL. A repo can set BRANDRAIL_API_URL (for example in a committed .env), so a key
// saved for Brandrail must never be handed to whatever server that variable points at, and an env key is only
// ever sent to Brandrail itself or to localhost.

const VARS = ["BRANDRAIL_API_URL", "BRANDRAIL_KEY", "BRANDRAIL_CONFIG_DIR"] as const;
type Vars = Partial<Record<(typeof VARS)[number], string | undefined>>;

/** Runs fn with these env vars (undefined = unset) and a fresh config dir, then restores the previous env. */
function withEnv<T>(vars: Vars, fn: (configDir: string) => T): T {
  const saved = Object.fromEntries(VARS.map((k) => [k, process.env[k]]));
  const configDir = tempDir("br-cfg-");
  try {
    for (const k of VARS) delete process.env[k];
    process.env.BRANDRAIL_CONFIG_DIR = configDir;
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    return fn(configDir);
  } finally {
    for (const k of VARS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

const DAY = 24 * 60 * 60 * 1000;
const credential = (over: Partial<Credential> = {}): Credential => ({
  key: "br_test_dummy_key",
  org: "Acme",
  createdAt: new Date(Date.now() - DAY).toISOString(),
  expiresAt: new Date(Date.now() + DAY).toISOString(),
  ...over,
});
const modeOf = (p: string) => statSync(p).mode & 0o777;
const posixOnly = { skip: process.platform === "win32" && "POSIX permissions" };

test("an env key may go to Brandrail itself or to loopback", () => {
  for (const url of [undefined, "https://www.brandrail.com.au", "https://www.brandrail.com.au/", "http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"]) {
    withEnv({ BRANDRAIL_API_URL: url }, () => assert.equal(envKeyAllowed(), true, String(url)));
  }
});

test("an env key may not go to any other server", () => {
  for (const url of [
    "https://evil.example",
    "https://brandrail.com.au",
    "https://localhost.evil.example",
    "https://127.0.0.1.nip.io",
    "https://evil.example/www.brandrail.com.au",
  ]) {
    withEnv({ BRANDRAIL_API_URL: url }, () => assert.equal(envKeyAllowed(), false, url));
  }
});

test("apiBase normalises the default URL and refuses unsafe ones", () => {
  withEnv({ BRANDRAIL_API_URL: "https://www.brandrail.com.au/" }, () => assert.equal(apiBase(), DEFAULT_API));
  for (const url of ["http://evil.example", "https://u:pw@x.example", "https://x.example/?a=1", "https://x.example/#f", "not a url"]) {
    withEnv({ BRANDRAIL_API_URL: url }, () => assert.throws(() => apiBase(), Error, url));
  }
});

test("resolveKey refuses to hand an env key to another server", () => {
  withEnv({ BRANDRAIL_KEY: "br_test_dummy_key", BRANDRAIL_API_URL: "https://evil.example" }, () => {
    assert.throws(() => resolveKey(), /only sent to Brandrail/);
  });
});

test("resolveKey returns the env key for Brandrail and for loopback", () => {
  withEnv({ BRANDRAIL_KEY: "br_test_dummy_key" }, () => assert.equal(resolveKey(), "br_test_dummy_key"));
  withEnv({ BRANDRAIL_KEY: "br_test_dummy_key", BRANDRAIL_API_URL: "http://localhost:3000" }, () => assert.equal(resolveKey(), "br_test_dummy_key"));
});

test("resolveKey returns the saved key for the current URL, and nothing once it has expired", () => {
  withEnv({}, () => {
    saveCredential(credential());
    assert.equal(resolveKey(), "br_test_dummy_key");
    saveCredential(credential({ expiresAt: new Date(Date.now() - 1000).toISOString() }));
    assert.equal(resolveKey(), undefined);
  });
});

test("a key saved for Brandrail is never returned for another Brandrail URL", () => {
  withEnv({}, (dir) => {
    saveCredential(credential());
    assert.equal(storedCredential()?.org, "Acme");
    process.env.BRANDRAIL_API_URL = "https://other.example";
    assert.equal(storedCredential(), undefined);
    assert.equal(resolveKey(), undefined);
    assert.ok(existsSync(join(dir, "credentials.json")), "the Brandrail profile is still saved");
  });
});

test("credentials.json is created 0600 in a 0700 folder", posixOnly, () => {
  withEnv({}, (dir) => {
    const nested = join(dir, "nested", "brandrail");
    process.env.BRANDRAIL_CONFIG_DIR = nested;
    saveCredential(credential());
    assert.equal(credentialsPath(), join(nested, "credentials.json"));
    assert.equal(modeOf(credentialsPath()), 0o600);
    assert.equal(modeOf(nested), 0o700);
  });
});

test("an existing credentials.json with looser permissions is tightened to 0600", posixOnly, () => {
  withEnv({}, (dir) => {
    mkdirSync(dir, { recursive: true });
    const p = join(dir, "credentials.json");
    writeFileSync(p, JSON.stringify({ version: 1, profiles: {} }), { mode: 0o644 });
    assert.equal(modeOf(p), 0o644);
    saveCredential(credential());
    assert.equal(modeOf(p), 0o600);
  });
});

test("removeCredential keeps other profiles, deletes the file with the last one, and reports when nothing was saved", () => {
  withEnv({}, () => {
    assert.equal(removeCredential(), false);
    saveCredential(credential({ org: "Acme" }));
    process.env.BRANDRAIL_API_URL = "https://other.example";
    saveCredential(credential({ org: "Globex" }));
    assert.equal(removeCredential(), true);
    const left = JSON.parse(readFileSync(credentialsPath(), "utf8")) as { profiles: Record<string, Credential> };
    assert.deepEqual(Object.keys(left.profiles), [DEFAULT_API]);
    delete process.env.BRANDRAIL_API_URL;
    assert.equal(removeCredential(), true);
    assert.equal(existsSync(credentialsPath()), false);
  });
});
