import { expect, test } from '@playwright/test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createTestHarness } from 'wrangler';

test('the built dashboard protects event views and lets maintainers manage events', async ({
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
		http.post('https://challenges.cloudflare.com/turnstile/v0/siteverify', async ({ request }) => {
			const token = new URLSearchParams(await request.text()).get('response');
			return HttpResponse.json({
				success: token?.startsWith('test-') === true,
				hostname: '127.0.0.1',
				action: 'talk_submission',
				cdata: token?.slice('test-'.length),
			});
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
					TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
					TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
					TURNSTILE_HOSTNAME: 'localhost,127.0.0.1',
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
		const requestDashboard = (token, path = '/dashboard') =>
			fetch(new URL(path, url), {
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
		const { id: pastEventId } = await db
			.prepare(
				`INSERT INTO events (title, starts_at, venue, address, published)
			 VALUES ('Previous Barcamp', unixepoch('2023-07-31T22:30:00Z'), 'Hall', 'Zürich', 1)
			 RETURNING id`,
			)
			.first();
		await db
			.prepare('INSERT INTO talks (event_id, title, speaker_name) VALUES (?1, ?2, ?3)')
			.bind(pastEventId, 'Building for the web', 'Alex Example')
			.run();
		await db
			.prepare(
				`WITH RECURSIVE numbers(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 12)
				 INSERT INTO talks (event_id, title, speaker_name)
				 SELECT ?1, printf('Talk %02d', n), 'Test Speaker' FROM numbers`,
			)
			.bind(pastEventId)
			.run();
		const pastEventPath = `/dashboard/events/${pastEventId}`;
		const restrictedEvent = await fetch(new URL(pastEventPath, url));
		expect(restrictedEvent.status).toBe(403);
		expect(restrictedEvent.headers.get('cache-control')).toBe('private, no-store');
		expect((await fetch(new URL(`${pastEventPath}/talks`, url))).status).toBe(403);
		expect((await requestDashboard(valid, `${pastEventPath}/talks`)).status).toBe(204);
		const missingEvent = await requestDashboard(valid, `/dashboard/events/${crypto.randomUUID()}`);
		expect(missingEvent.status).toBe(404);
		expect(await missingEvent.text()).toContain('Event not found');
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
		await expect(events.getByRole('switch')).toHaveCount(0);
		await expect(pastEvent.getByRole('heading', { name: 'Previous Barcamp' })).toBeVisible();
		await expect(pastEvent.locator('time')).toHaveText(['1 Aug 2023', '00:30']);
		await expect(pastEvent.getByText('Hall · Zürich')).toBeVisible();
		await expect(pastEvent.locator('svg[aria-hidden="true"]')).toBeVisible();
		await expect(createEvent).toBeVisible();
		expect(await rightEdge(createEvent)).toBeCloseTo(await rightEdge(events));
		const pastCard = pastEvent.getByRole('link', { name: 'Previous Barcamp' });
		await expect(pastCard).toHaveAttribute('href', pastEventPath);
		await pastCard.click();
		await expect(page).toHaveURL(new URL(pastEventPath, url).href);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Previous Barcamp');
		await expect(page.locator('[data-live-talks]')).toHaveCount(0);
		await expect(page.locator('main time')).toHaveText(/1 August 2023.*00:30/);
		const details = page.getByRole('region', { name: 'Event details' });
		const detailsHeading = details.getByRole('heading', { level: 2, name: 'Event details' });
		await expect(detailsHeading).toBeVisible();
		await expect(page.locator('.event-overview > h2')).toHaveText('Event details');
		const icons = details.locator('.event-facts svg[aria-hidden="true"]');
		await expect(icons).toHaveCount(2);
		const headingSize = await detailsHeading.evaluate(
			(heading) => getComputedStyle(heading).fontSize,
		);
		for (const control of await details.getByRole('switch').all()) {
			await expect(control.locator('.switch-copy')).toHaveCSS('font-size', headingSize);
		}
		for (const icon of await icons.all()) {
			const { iconCenter, textCenter, iconRight, textLeft } = await icon.evaluate((element) => {
				const iconBox = element.getBoundingClientRect();
				const textBox = element.closest('dt').nextElementSibling.getBoundingClientRect();
				return {
					iconCenter: iconBox.y + iconBox.height / 2,
					textCenter: textBox.y + textBox.height / 2,
					iconRight: iconBox.right,
					textLeft: textBox.left,
				};
			});
			expect(iconCenter).toBeCloseTo(textCenter);
			expect(iconRight).toBeLessThan(textLeft);
		}
		await expect(page.getByText('Published', { exact: true })).toBeVisible();
		const talks = page.getByRole('region', { name: 'Talks' });
		await expect(talks.getByRole('heading', { name: 'Talks', level: 2 })).toBeVisible();
		const talkList = talks.getByRole('region', { name: 'Talks assigned to this event' });
		const firstTalk = talkList.getByRole('article').filter({ hasText: 'Building for the web' });
		await expect(firstTalk).toHaveText(/Building for the web.*Alex Example/);
		await expect(talkList).toHaveAttribute('data-virtual');
		const avatar = firstTalk.locator('img');
		await expect.poll(() => avatar.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
		for (const width of [320, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			await expect
				.poll(() =>
					firstTalk.evaluate((card) => {
						const cardBox = card.getBoundingClientRect();
						const avatarBox = card.querySelector('img').getBoundingClientRect();
						const titleBox = card.querySelector('h3').getBoundingClientRect();
						return [
							avatarBox.left - cardBox.left,
							avatarBox.top - cardBox.top,
							cardBox.bottom - avatarBox.bottom,
							avatarBox.right < titleBox.left,
						];
					}),
				)
				.toEqual([8, 8, 8, true]);
		}
		const lastTalk = talkList.getByRole('heading', { name: 'Talk 12', exact: true });
		await expect(lastTalk).toHaveCount(0);
		await talkList.press('End');
		await expect(lastTalk).toBeVisible();
		await expect(firstTalk).toHaveCount(0);
		const backLink = page.getByRole('link', { name: 'Back to events' });
		await expect(backLink.locator('svg[aria-hidden="true"]')).toBeVisible();
		await backLink.click();
		await expect(page).toHaveURL(new URL('/dashboard?events=past', url).href);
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
		await page.getByLabel('Start date and time').fill('2099-01-15T09:00');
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
		const draft = await db
			.prepare('SELECT id, published, starts_at FROM events WHERE title = ?')
			.bind('Future Barcamp')
			.first();
		expect(draft).toMatchObject({
			published: 0,
			starts_at: Date.parse('2099-01-15T08:00Z') / 1000,
		});
		await expect(events.getByRole('switch')).toHaveCount(0);
		await page.setViewportSize({ width: 320, height: 740 });
		await upcomingEvent.getByRole('link', { name: 'Future Barcamp' }).press('Enter');
		await expect(page).toHaveURL(new URL(`/dashboard/events/${draft.id}`, url).href);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Future Barcamp');
		await expect(page.getByText('Future Hall')).toBeVisible();
		await expect(page.getByText('Tellstrasse 31, Zürich')).toBeVisible();
		await expect(page.getByText('Draft', { exact: true })).toBeVisible();
		await expect(talks.getByText('No talks have been assigned to this event yet.')).toBeVisible();
		await expect(talks.getByText('Building for the web')).toHaveCount(0);
		expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBe(320);

		const status = page.getByRole('switch', { name: 'Event status' });
		const submissions = page.getByRole('switch', { name: 'Talk submissions' });
		for (const width of [320, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			expect(await rightEdge(status)).toBeCloseTo(await rightEdge(submissions));
			const { facts, switches } = await details.evaluate((card) => {
				const centerY = (element) => {
					const { top, height } = element.getBoundingClientRect();
					return top + height / 2;
				};
				return {
					facts: Array.from(card.querySelectorAll('.event-facts dd'), centerY),
					switches: Array.from(card.querySelectorAll('.switch-track'), centerY),
				};
			});
			expect(facts[0]).toBeCloseTo(switches[0], 0);
			expect(facts[1]).toBeCloseTo(switches[1], 0);
		}
		await expect(submissions).not.toBeChecked();
		await submissions.press('Space');
		await expect(submissions).toBeChecked();
		await expect(status).not.toBeChecked();
		await status.click();
		await expect(status).toBeChecked();
		await expect(submissions).toBeChecked();

		const submitTalkPage = new URL('/submit-talk', url);
		expect(await (await fetch(submitTalkPage)).text()).toContain('Talk submissions are closed');
		const liveTalksPath = `/dashboard/events/${draft.id}/talks`;
		await expect(page.locator('[data-live-talks]')).toHaveCount(0);
		expect((await requestDashboard(valid, liveTalksPath)).status).toBe(204);
		await db.prepare('UPDATE events SET starts_at = unixepoch() WHERE id = ?').bind(draft.id).run();
		expect(await (await fetch(submitTalkPage)).text()).toContain('id="talk-form"');

		await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': valid });
		const opened = page.waitForEvent(
			'websocket',
			(socket) => new URL(socket.url()).pathname === liveTalksPath,
		);
		const initialRefresh = page.waitForResponse(new URL(liveTalksPath, url).href);
		await page.reload();
		const liveSocket = await opened;
		const liveResponse = await initialRefresh;
		expect(liveResponse.headers()['cache-control']).toBe('private, no-store');
		expect(await liveResponse.json()).toEqual([]);
		const talkTitle = 'A live talk submission';
		const submissionKey = crypto.randomUUID();
		const broadcast = liveSocket.waitForEvent('framereceived', {
			predicate: ({ payload }) => payload === 'refresh',
			timeout: 5000,
		});
		const created = await page.request.post(new URL('/api/submissions', url).href, {
			headers: { Origin: url.origin },
			form: {
				event_id: draft.id,
				submission_key: submissionKey,
				title: talkTitle,
				speaker: 'Live Speaker',
				'cf-turnstile-response': `test-${submissionKey}`,
			},
		});
		expect(created.status()).toBe(201);
		await broadcast;
		await expect(talks.getByRole('heading', { name: talkTitle })).toBeVisible({ timeout: 10_000 });
		await expect(talks.getByText('Live Speaker')).toBeVisible();
		await expect(talks.getByText('No talks have been assigned to this event yet.')).toBeHidden();

		await submissions.click();
		await expect(submissions).not.toBeChecked();
		await expect(status).toBeChecked();
		expect(await (await fetch(submitTalkPage)).text()).toContain('Talk submissions are closed');
		await status.click();
		await expect(status).not.toBeChecked();
	} finally {
		network.close();
		await worker.close();
	}
});
