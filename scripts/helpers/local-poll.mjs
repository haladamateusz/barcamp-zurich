import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';

const root = fileURLToPath(new URL('../../', import.meta.url));
const wrangler = fileURLToPath(
	new URL('../../node_modules/wrangler/bin/wrangler.js', import.meta.url),
);
const seedConfigPath = fileURLToPath(new URL('../../wrangler.seed.jsonc', import.meta.url));

export const day = new Intl.DateTimeFormat('en-CA', {
	timeZone: 'Europe/Zurich',
	dateStyle: 'short',
}).format(new Date());

export function d1Local(args, stdio = 'inherit') {
	const persistPath = process.env.BARCAMP_LOCAL_PERSIST_PATH;
	return execFileSync(
		process.execPath,
		[
			wrangler,
			'd1',
			...args,
			'--local',
			'--config',
			seedConfigPath,
			...(persistPath ? ['--persist-to', persistPath] : []),
		],
		{
			cwd: root,
			encoding: 'utf8',
			stdio,
		},
	);
}

export function openLocalStorage() {
	const persistPath = process.env.BARCAMP_LOCAL_PERSIST_PATH;
	return getPlatformProxy({
		configPath: seedConfigPath,
		remoteBindings: false,
		// Wrangler adds v3 to --persist-to; getPlatformProxy needs it explicitly.
		...(persistPath ? { persist: { path: resolve(root, persistPath, 'v3') } } : {}),
	});
}

export function sqlString(value) {
	return `'${value.replaceAll("'", "''")}'`;
}
