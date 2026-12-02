import { RULES } from "@brandrail/engine";

export function cmdRules(): number {
  for (const r of RULES) process.stdout.write(`${r.id.padEnd(28)} ${r.defaultSeverity.padEnd(8)} ${r.description}\n`);
  return 0;
}
