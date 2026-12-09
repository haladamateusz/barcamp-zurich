import { expect, test } from '@playwright/test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createTestHarness } from 'wrangler';

test('the built dashboard protects the event views and lets maintainers create drafts', async ({
	page,
}) => {
	const teamDomain = 'dashboard-test.cloudflareaccess.com';
	const issuer = `https://${teamDomain}`;
	const audience = 'dashboard-test-audience';
	const email = 'maintainer@example.test';
	const displayName = 'Dashboard Maintainer';
	const identityUrl = `${issuer}/cdn-cgi/access/get-identity`;
	let identityRequests = 0;
	let hasExpectedCookie = false;
	const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
	const testKey = { ...(await exportJWK(publicKey)), kid: 'dashboard-test-key' };
	const signedToken = (aud, expires) =>
		new SignJWT({ email })
			.setProtectedHeader({ alg: 'RS256', kid: testKey.kid })
			.setIssuer(issuer)
			.setSubject('test-maintainer-id')
			.setAudience(aud)
			.setExpirationTime(expires)
			.sign(privateKey);
	const [valid, wrongAudience, expired] = await Promise.all([
		signedToken(audience, '5m'),
		signedToken('staging-audience', '5m'),
		signedToken(audience, Math.floor(Date.now() / 1000) - 60),
	]);

	const network = setupServer(
		http.get(`${issuer}/cdn-cgi/access/certs`, () => HttpResponse.json({ keys: [testKey] })),
		http.get(identityUrl, ({ request }) => {
			identityRequests++;
			hasExpectedCookie = request.headers.get('cookie') === `CF_Authorization=${valid}`;
			return HttpResponse.json({ email, name: displayName, ip: '192.0.2.1' });
		}),
	);
	const worker = createTestHarness({
		workers: [
			{
				configPath: './dist/server/wrangler.json',
				prebuiltWorkerDir: './dist/server',
				vars: {
					DASHBOARD_ACCESS_TEAM_DOMAIN: teamDomain,
					DASHBOARD_ACCESS_AUD: audience,
					DASHBOARD_LOCAL_AUTH: 'true',
				},
			},
		],
	});

	network.listen();
	try {
		const { url } = await worker.listen();
		const app = worker.getWorker();
		await app.applyD1Migrations('DB');
		const { DB: db } = await app.getEnv();
		const requestDashboard = (token) =>
			fetch(new URL('/dashboard', url), {
				headers: { 'Cf-Access-Jwt-Assertion': token },
			});

		for (const path of ['/dashboard', '/dashboard/', '/dashboard/api/future-endpoint']) {
			const response = await fetch(new URL(path, url));
			expect(response.status).toBe(403);
			expect(response.headers.get('cache-control')).toBe('private, no-store');
		}

		const [claimHeader, claimBody, signature] = valid.split('.');
		const modifiedSignature = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
		const invalidSignature = [claimHeader, claimBody, modifiedSignature].join('.');

		for (const token of ['invalid', wrongAudience, expired, invalidSignature]) {
			expect((await requestDashboard(token)).status).toBe(403);
		}
		expect(identityRequests).toBe(0);

		const response = await requestDashboard(valid);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('private, no-store');
		const html = await response.text();
		expect(identityRequests).toBe(1);
		expect(hasExpectedCookie).toBe(true);
		expect(html).toContain('>Hello Dashboard</h1>');
		expect(html).not.toContain('Signed in as');
		expect(html).not.toContain(email);
		expect(html).not.toContain(displayName);
		expect(html).not.toContain('192.0.2.1');

		for (const profileResponse of [
			() => HttpResponse.json({ email }),
			() => HttpResponse.json({ email: 'other@example.test', name: displayName }),
			() => new HttpResponse(null, { status: 503 }),
		]) {
			network.use(http.get(identityUrl, profileResponse));
			const fallback = await requestDashboard(valid);
			expect(fallback.status).toBe(200);
			const fallbackHtml = await fallback.text();
			expect(fallbackHtml).toContain('>Hello</h1>');
			expect(fallbackHtml).not.toContain(email);
			expect(fallbackHtml).not.toContain(displayName);
		}

		network.resetHandlers();
		await db
			.prepare(
				`INSERT INTO events (title, starts_at, venue, address, published)
			 VALUES ('Previous Barcamp', unixepoch('2023-07-31T22:30:00Z'), 'Hall', 'Zürich', 1)`,
			)
			.run();
		await page.route('**/*', (route) => {
			if (new URL(route.request().url()).origin !== url.origin) return route.abort();
			return route.continue({
				headers: { ...route.request().headers(), 'cf-access-jwt-assertion': valid },
			});
		});
		await page.setViewportSize({ width: 320, height: 740 });
		await page.goto(new URL('/dashboard', url).href);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hello Dashboard');
		await expect(page.getByRole('heading', { level: 2 })).toHaveText('Events');
		await expect(page.getByText('No Upcoming Events')).toBeVisible();
		expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBe(320);
		const createEvent = page.getByRole('link', { name: 'Create Event' });
		const events = page.getByRole('region', { name: 'Events' });
		const rightEdge = (locator) =>
			locator.evaluate((element) => element.getBoundingClientRect().right);
		const buttonBox = await createEvent.boundingBox();
		const eventsBox = await events.boundingBox();
		expect(buttonBox.x + buttonBox.width / 2).toBeCloseTo(eventsBox.x + eventsBox.width / 2);

		await page.setViewportSize({ width: 1280, height: 800 });
		expect(await rightEdge(createEvent)).toBeCloseTo(await rightEdge(events));
		const switcher = page.getByRole('navigation', { name: 'Event views' });
		const switcherBox = await switcher.boundingBox();
		const desktopButtonBox = await createEvent.boundingBox();
		const desktopEventsBox = await events.boundingBox();
		expect(switcherBox.x + switcherBox.width / 2).toBeCloseTo(
			desktopEventsBox.x + desktopEventsBox.width / 2,
			0,
		);
		expect(desktopButtonBox.y + desktopButtonBox.height / 2).toBeCloseTo(
			switcherBox.y + switcherBox.height / 2,
			0,
		);
		await switcher.getByRole('link', { name: 'Past' }).click();
		await expect(switcher.getByRole('link', { name: 'Past' })).toHaveAttribute(
			'aria-current',
			'page',
		);
		const pastEvent = events.getByRole('listitem').filter({ hasText: 'Previous Barcamp' });
		await expect(pastEvent.getByRole('heading', { name: 'Previous Barcamp' })).toBeVisible();
		await expect(pastEvent.locator('time')).toHaveText(['1 Aug 2023', '00:30']);
		await expect(pastEvent.getByText('Hall · Zürich')).toBeVisible();
		await expect(pastEvent.locator('svg[aria-hidden="true"]')).toBeVisible();
		await expect(createEvent).toBeVisible();
		expect(await rightEdge(createEvent)).toBeCloseTo(await rightEdge(events));
		await switcher.getByRole('link', { name: 'Upcoming' }).click();
		await expect(page.getByText('Previous Barcamp')).toHaveCount(0);

		await switcher.getByRole('link', { name: 'Past' }).click();
		await createEvent.click();
		const actions = page.locator('.form-actions');
		const saveDraft = page.getByRole('button', { name: 'Save draft' });
		expect(await rightEdge(saveDraft)).toBeCloseTo(await rightEdge(actions));
		await expect(page.getByRole('link', { name: 'Cancel' })).toHaveCSS(
			'text-decoration-line',
			'none',
		);
		await page.setViewportSize({ width: 320, height: 740 });
		await expect(actions).toHaveCSS('justify-content', 'center');
		expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBe(320);
		await page.getByLabel('Event title').fill('Future Barcamp');
		await page.getByLabel('Venue').fill('Future Hall');
		await page.getByLabel('Address').fill('Tellstrasse 31, Zürich');
		await page.getByLabel('Start date and time (Zürich)').fill('2099-01-15T09:00');
		await saveDraft.click();
		const upcomingEvent = events.getByRole('listitem').filter({ hasText: 'Future Barcamp' });
		const upcomingTitle = upcomingEvent.getByRole('heading', { name: 'Future Barcamp' });
		await expect(upcomingTitle).toBeVisible();
		await expect(upcomingEvent.locator('time')).toHaveText(['15 Jan 2099', '09:00']);
		await expect(upcomingEvent.getByText('Future Hall · Tellstrasse 31, Zürich')).toBeVisible();
		await expect(upcomingEvent.locator('svg[aria-hidden="true"]')).toBeVisible();
		expect(await rightEdge(upcomingEvent.locator('time').first())).toBeLessThan(
			(await upcomingTitle.boundingBox()).x,
		);
		expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBe(320);
		await expect(page.getByText('Draft', { exact: true })).toBeVisible();
		for (const width of [320, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			const { dateTop, dotTop, cardTop } = await upcomingEvent.evaluate((row) => ({
				dateTop: row.querySelector('.event-date span').getBoundingClientRect().top,
				dotTop: row.getBoundingClientRect().top + parseFloat(getComputedStyle(row, '::after').top),
				cardTop: row.querySelector('.event-details').getBoundingClientRect().top,
			}));
			expect(dateTop).toBeCloseTo(cardTop);
			expect(dotTop).toBeCloseTo(cardTop);
		}
		expect(await rightEdge(createEvent)).toBeCloseTo(await rightEdge(events));
		expect(
			await db
				.prepare('SELECT published, starts_at FROM events WHERE title = ?')
				.bind('Future Barcamp')
				.first(),
		).toEqual({ published: 0, starts_at: Date.parse('2099-01-15T08:00Z') / 1000 });
	} finally {
		network.close();
		await worker.close();
	}
});
