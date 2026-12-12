import { readFile } from 'node:fs/promises';
import { ensurePollQrCodes } from '../../shared/poll-qr-codes.ts';

export async function seedPollQrCodes(env) {
	const logo = await readFile(new URL('../../public/logo.svg', import.meta.url), 'utf8');
	const { results: polls } = await env.DB.prepare(
		'SELECT polls.id FROM polls JOIN events ON events.id = polls.event_id',
	).all();
	let stored = 0;
	for (const { id } of polls) {
		stored += await ensurePollQrCodes(env.QR_CODES, id, env.DASHBOARD_WEBSITE_ORIGIN, logo);
	}
	console.log(`Stored ${stored} new QR codes for ${polls.length} polls.`);
}
