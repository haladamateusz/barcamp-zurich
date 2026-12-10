import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createTestHarness } from 'wrangler';

const turnstile = 'https://challenges.cloudflare.com/turnstile/v0';

export async function withVotingWorker(use, testInfo, { vars = {}, handlers = [] } = {}) {
	const worker = createTestHarness({
		workers: [
			{
				configPath: './dist/server/wrangler.json',
				prebuiltWorkerDir: './dist/server',
				vars: { TURNSTILE_SITE_KEY: 'test-site-key', TURNSTILE_HOSTNAME: '127.0.0.1', ...vars },
				secrets: { TURNSTILE_SECRET_KEY: 'test-secret-key' },
			},
		],
	});
	const network = setupServer(
		...handlers,
		http.post(`${turnstile}/siteverify`, async ({ request }) => {
			const body = new URLSearchParams(await request.text());
			const token = body.get('response');
			if (body.get('secret') !== 'test-secret-key' || !token?.startsWith('test-')) {
				return HttpResponse.json({ success: false });
			}
			return HttpResponse.json({
				success: true,
				hostname: '127.0.0.1',
				action: 'talk_submission',
				cdata: token.slice('test-'.length),
			});
		}),
	);
	network.listen();
	try {
		const { url } = await worker.listen();
		const app = worker.getWorker();
		await app.applyD1Migrations('DB');
		const { DB: db } = await app.getEnv();
		await use({ url, db });
	} finally {
		if (testInfo.status !== testInfo.expectedStatus) worker.debug();
		network.close();
		await worker.close();
	}
}

export async function stubTurnstile(page) {
	await page.route(`${turnstile}/api.js?render=explicit`, (route) =>
		route.fulfill({
			contentType: 'application/javascript',
			body: `window.turnstile = {
			render(element, options) {
				this.verify = () => options.callback('test-' + options.cData);
				this.verify();
				return 'test-widget';
			},
			reset() { this.verify(); },
		};`,
		}),
	);
}

export async function addPollTalks(db, pollId, ...titles) {
	const speaker = await db
		.prepare("INSERT INTO speakers (name) VALUES ('Test Speaker') RETURNING id")
		.first();
	const inserts = await db.batch(
		titles.map((title) =>
			db
				.prepare(
					'INSERT INTO talks (event_id, title, speaker_id) SELECT event_id, ?, ? FROM polls WHERE id = ? RETURNING id',
				)
				.bind(title, speaker.id, pollId),
		),
	);
	return inserts.map(({ results: [talk] }) => talk.id);
}

export async function openPoll(db, startsAt = new Date()) {
	const day = new Intl.DateTimeFormat('en-CA', {
		timeZone: 'Europe/Zurich',
		dateStyle: 'short',
	}).format(startsAt);
	const venue = await db
		.prepare(
			"INSERT INTO venues (title, street) VALUES ('Test venue', 'Test address') RETURNING id",
		)
		.first();
	const event = await db
		.prepare(
			`
		INSERT INTO events (title, starts_at, venue_id, public, talk_submissions_open)
		VALUES ('Test Barcamp', ?, ?, 1, 1)
		RETURNING id
	`,
		)
		.bind(Math.floor(startsAt.getTime() / 1000), venue.id)
		.first();
	return db
		.prepare(
			`
		INSERT INTO polls (day, event_id, voting_open) VALUES (?, ?, 1) RETURNING id
	`,
		)
		.bind(day, event.id)
		.first();
}
