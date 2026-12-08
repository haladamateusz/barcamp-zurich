import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const wrangler = fileURLToPath(new URL('../../node_modules/wrangler/bin/wrangler.js', import.meta.url));

export const day = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Zurich',
  dateStyle: 'short',
}).format(new Date());

export const ballotDurationSeconds = 3600;

export function d1Local(args, stdio = 'inherit') {
  return execFileSync(process.execPath, [wrangler, 'd1', ...args, '--local'], {
    cwd: root,
    encoding: 'utf8',
    stdio,
  });
}

export function sqlString(value) {
  return `'${value.replaceAll("'", "''")}'`;
}
