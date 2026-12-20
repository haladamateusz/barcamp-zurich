import { test as base } from '@playwright/test';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createTestHarness } from 'wrangler';

const turnstile = 'https://challenges.cloudflare.com/turnstile/v0';

export const test = base.extend({
	// eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring for fixture dependencies.
	worker: async ({}, use, testInfo) => withVotingWorker(use, testInfo),
});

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
		const { DB: db, SPEAKER_PHOTOS: speakerPhotos, QR_CODES: qrCodes } = await app.getEnv();
		await use({ url, app, db, speakerPhotos, qrCodes });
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
