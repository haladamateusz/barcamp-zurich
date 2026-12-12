import { d1Local, openLocalStorage } from './helpers/local-poll.mjs';

d1Local(['migrations', 'apply', 'DB']);

const { env, dispose } = await openLocalStorage();
try {
	// Delete dependent records first in one D1 transaction.
	const tables = ['votes', 'talks', 'polls', 'speakers', 'events'];
	const results = await env.DB.batch(tables.map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
	for (const [index, table] of tables.entries()) {
		console.log(`Removed ${results[index].meta.changes} rows from local ${table}.`);
	}

	for (const [bucket, label] of [
		[env.SPEAKER_PHOTOS, 'speaker photo'],
		[env.QR_CODES, 'QR code'],
	]) {
		let deleted = 0;
		// After deleting a page, list from the start again to get the remaining objects.
		while (true) {
			const { objects } = await bucket.list({ limit: 1000 });
			if (objects.length === 0) break;
			await bucket.delete(objects.map(({ key }) => key));
			deleted += objects.length;
		}
		console.log(`Removed ${deleted} objects from the local ${label} bucket.`);
	}
} finally {
	await dispose();
}
