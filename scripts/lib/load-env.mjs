import fs from 'node:fs';
import path from 'node:path';

export function loadEnvFile(envPath) {
  const resolved = path.resolve(envPath);
  const lines = fs.readFileSync(resolved, 'utf8').split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(lines[index]);
    if (!match) continue;
    const [, key] = match;
    let value = match[2];

    if (value.startsWith('"')) {
      while (!/(?:^|[^\\])"$/.test(value) && index + 1 < lines.length) {
        index += 1;
        value += `\n${lines[index]}`;
      }
      value = value.slice(1, -1);
    } else if (value.startsWith("'")) {
      while (!value.endsWith("'") && index + 1 < lines.length) {
        index += 1;
        value += `\n${lines[index]}`;
      }
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  }

  return resolved;
}

export function loadEnvFileFromArgs() {
  const arg = process.argv.find((value) => value.startsWith('--env-file='));
  if (!arg) return null;
  return loadEnvFile(arg.slice('--env-file='.length));
}
