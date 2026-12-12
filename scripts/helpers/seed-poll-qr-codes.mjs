import { readFile } from 'node:fs/promises';
import { ensurePollQrCodes } from '../../shared/poll-qr-codes.ts';
import { openLocalStorage } from './local-poll.mjs';

export async function seedPollQrCodes() {
	const logo = await readFile(new URL('../../public/logo.svg', import.meta.url), 'utf8');
	const { env, dispose } = await openLocalStorage();
	try {
		const { results: polls } = await env.DB.prepare(
			'SELECT polls.id FROM polls JOIN events ON events.id = polls.event_id',
		).all();
		let stored = 0;
		for (const { id } of polls) {
			stored += await ensurePollQrCodes(env.QR_CODES, id, env.DASHBOARD_WEBSITE_ORIGIN, logo);
		}
		console.log(`Stored ${stored} new QR codes for ${polls.length} local polls.`);
	} finally {
		await dispose();
	}
}
