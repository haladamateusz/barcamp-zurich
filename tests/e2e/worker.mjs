import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createTestHarness } from 'wrangler';

const turnstile = 'https://challenges.cloudflare.com/turnstile/v0';

export async function withVotingWorker(use, testInfo) {
	const worker = createTestHarness({
		workers: [
			{
				configPath: './dist/server/wrangler.json',
				prebuiltWorkerDir: './dist/server',
				vars: { TURNSTILE_SITE_KEY: 'test-site-key', TURNSTILE_HOSTNAME: '127.0.0.1' },
				secrets: { TURNSTILE_SECRET_KEY: 'test-secret-key' },
			},
		],
	});
	const network = setupServer(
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
				options.callback('test-' + options.cData);
				return 'test-widget';
			},
			reset() {},
		};`,
		}),
	);
}

export async function openBallot(db) {
	const now = Math.floor(Date.now() / 1000);
	const day = new Intl.DateTimeFormat('en-CA', {
		timeZone: 'Europe/Zurich',
		dateStyle: 'short',
	}).format(new Date());
	const event = await db
		.prepare(
			`
		INSERT INTO events (title, starts_at, venue, address, published, talk_submissions_open)
		VALUES ('Test Barcamp', ?, 'Test venue', 'Test address', 1, 1)
		RETURNING id
	`,
		)
		.bind(now)
		.first();
	return db
		.prepare(
			`
		INSERT INTO vote_polls (day, event_id, opens_at, closes_at) VALUES (?, ?, ?, ?) RETURNING id
	`,
		)
		.bind(day, event.id, now - 60, now + 3600)
		.first();
}
