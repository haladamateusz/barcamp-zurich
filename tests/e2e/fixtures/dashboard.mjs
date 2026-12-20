import { expect, test as base } from '@playwright/test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { http, HttpResponse } from 'msw';
import { withVotingWorker } from './worker.mjs';

export const test = base.extend({
	// eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring for fixture dependencies.
	worker: async ({}, use, testInfo) => {
		const team = 'event-day-test.cloudflareaccess.com';
		const issuer = `https://${team}`;
		const defaultAudience = 'event-day-dashboard';

		const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
		const key = { ...(await exportJWK(publicKey)), kid: 'event-day-key' };
		const signToken = ({
			email = 'organizer@example.test',
			audience = defaultAudience,
			expires = '5m',
		} = {}) =>
			new SignJWT({ email })
				.setProtectedHeader({ alg: 'RS256', kid: key.kid })
				.setIssuer(issuer)
				.setAudience(audience)
				.setSubject('event-day-organizer')
				.setExpirationTime(expires)
				.sign(privateKey);
		const token = await signToken();

		await withVotingWorker(
			(worker) => {
				const dashboard = new URL(worker.url);
				dashboard.hostname = 'localhost';
				return use({ ...worker, dashboard, token, signToken });
			},
			testInfo,
			{
				vars: {
					DASHBOARD_ACCESS_TEAM_DOMAIN: team,
					DASHBOARD_ACCESS_AUD: defaultAudience,
					DASHBOARD_HOST: 'localhost',
				},
				handlers: [
					http.get(`${issuer}/cdn-cgi/access/certs`, () => HttpResponse.json({ keys: [key] })),
				],
			},
		);
	},
	organizer: async ({ browser, worker }, use) => {
		const organizer = await browser.newPage({
			extraHTTPHeaders: { 'Cf-Access-Jwt-Assertion': worker.token },
		});
		try {
			await organizer.route('**/*', (route) =>
				new URL(route.request().url()).origin === worker.dashboard.origin
					? route.continue()
					: route.abort(),
			);
			await use(organizer);
		} finally {
			await organizer.close();
		}
	},
});

export async function chooseOption(page, field, option) {
	await page.getByRole('button', { name: new RegExp(`^${field}\\b`) }).click();
	await page.getByRole('option', { name: option, exact: true }).click();
}

export async function chooseStart(page, date, time) {
	await page.getByRole('button', { name: /^Start date\b/ }).click();
	const grid = page.getByRole('grid');
	const day = grid.locator(`[data-type="day"][data-value="${date}"]`);
	const firstDay = await grid.locator('[data-type="day"]').first().getAttribute('data-value');
	if ((await day.count()) === 0) {
		const direction = date < firstDay ? 'Previous' : 'Next';
		await page.getByRole('button', { name: direction, exact: true }).click();
	}
	await day.click();
	await page.getByLabel('Start time', { exact: true }).fill(time);
}

export async function setVisibility(organizer, visibility) {
	await organizer.getByRole('link', { name: 'Edit event' }).click();
	await chooseOption(organizer, 'Visibility', visibility);
	await organizer.getByRole('button', { name: 'Save changes' }).click();
	await expect(organizer.getByRole('heading', { name: 'Edit event' })).toHaveCount(0);
	await expect(organizer.getByText(visibility, { exact: true })).toBeVisible();
}
