import { apiBase } from "../api.ts";
import { NO_KEY, removeCredential, storedCredential } from "../credentials.ts";
import { log } from "../log.ts";

export function cmdWhoami(): number {
  if (process.env.BRANDRAIL_KEY) {
    log(`Using BRANDRAIL_KEY from the environment (${process.env.BRANDRAIL_KEY.slice(0, 12)}…) against ${apiBase()}.`);
    return 0;
  }
  const c = storedCredential();
  if (!c) {
    log(NO_KEY);
    return 1;
  }
  const days = Math.ceil((Date.parse(c.expiresAt) - Date.now()) / 864e5);
  log(`Connected to ${c.org} at ${apiBase()} with key ${c.key.slice(0, 12)}… (${days > 0 ? `expires in ${days} days` : "expired: run brandrail connect"}).`);
  return days > 0 ? 0 : 1;
}

export function cmdLogout(): number {
  const removed = removeCredential();
  log(removed ? `✔ removed the saved sign-in for ${apiBase()}. Revoke the key in Dashboard → Connect → API keys if it may have leaked.` : "Not signed in.");
  return 0;
}
