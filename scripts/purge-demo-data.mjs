import { parseArgs } from 'node:util';
import { openDevelopmentStorage } from './helpers/development-storage.mjs';
import { d1Local, openLocalStorage } from './helpers/local-poll.mjs';
import { purgeDemoData } from './helpers/purge-demo-data.mjs';

const {
	values: { development },
} = parseArgs({ options: { development: { type: 'boolean' } } });
if (!development) d1Local(['migrations', 'apply', 'DB']);

const { env, dispose } = await (development ? openDevelopmentStorage() : openLocalStorage());
try {
	if (development) {
		// Check both remote buckets before deleting database rows.
		await Promise.all([env.SPEAKER_PHOTOS.list({ limit: 1 }), env.QR_CODES.list({ limit: 1 })]);
	}
	await purgeDemoData(env);
} finally {
	await dispose();
}
