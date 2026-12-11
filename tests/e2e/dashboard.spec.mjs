import { readFile } from 'node:fs/promises';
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
		const { DB: db, SPEAKER_PHOTOS: speakerPhotos } = await app.getEnv();
		const requestDashboard = (token, path = '/dashboard/events') =>
			fetch(new URL(path, url), {
				headers: { 'Cf-Access-Jwt-Assertion': token },
			});

		for (const path of [
			'/dashboard',
			'/dashboard/',
			'/dashboard/events',
			'/dashboard/speakers',
			'/dashboard/venues',
			'/dashboard/api/future-endpoint',
		]) {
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

		for (const [path, query] of [
			['/dashboard', ''],
			['/dashboard/', ''],
			['/dashboard?events=past', '?events=past'],
			['/dashboard/?create=1', '?create=1'],
		]) {
			const redirect = await fetch(new URL(path, url), {
				headers: { 'Cf-Access-Jwt-Assertion': valid },
				redirect: 'manual',
			});
			expect(redirect.status).toBe(307);
			expect(redirect.headers.get('location')).toBe(`/dashboard/events${query}`);
			expect(redirect.headers.get('cache-control')).toBe('private, no-store');
		}
		expect(identityRequests).toBe(0);

		const response = await requestDashboard(valid);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('private, no-store');
		const html = await response.text();
		expect(identityRequests).toBe(1);
		expect(hasExpectedCookie).toBe(true);
		expect(html).toMatch(/<p class="desktop-first-name"[^>]*>\s*Dashboard\s*<\/p>/);
		expect(html).not.toContain('Signed in as');
		expect(html).not.toContain(email);
		expect(html).not.toContain(displayName);
		expect(html).not.toContain('192.0.2.1');

		const dashboardLinks = page.getByRole('navigation', { name: 'Dashboard navigation' });
		const navbarName = page
			.getByRole('banner')
			.getByText('Dashboard', { exact: true })
			.filter({ visible: true });
		const mobileMenu = page.getByLabel('Navigation menu');
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.route('**/*', (route) => {
			if (new URL(route.request().url()).origin !== url.origin) return route.abort();
			return route.continue({
				headers: { ...route.request().headers(), 'cf-access-jwt-assertion': valid },
			});
		});
		await page.goto(new URL('/dashboard/events', url).href);
		await expect(navbarName).toBeVisible();
		await expect(dashboardLinks.getByRole('list').first().getByRole('link')).toHaveText([
			'Events',
			'Speakers',
			'Venues',
		]);
		await expect(dashboardLinks.getByRole('link', { name: 'Events' })).toHaveAttribute(
			'aria-current',
			'page',
		);
		const sectionHeading = page.getByRole('heading', { level: 1 });
		const eventsHeading = await sectionHeading.boundingBox();
		await dashboardLinks.getByRole('link', { name: 'Speakers' }).click();
		await expect(sectionHeading).toHaveText('Speakers');
		await expect(navbarName).toBeVisible();
		const speakersHeading = await sectionHeading.boundingBox();
		expect(speakersHeading.x).toBeCloseTo(eventsHeading.x, 0);
		expect(speakersHeading.y).toBeCloseTo(eventsHeading.y, 0);
		expect(speakersHeading.height).toBeCloseTo(eventsHeading.height, 0);
		await expect(page.getByText('No speakers yet.')).toBeVisible();
		await expect(dashboardLinks.getByRole('link', { name: 'Speakers' })).toHaveAttribute(
			'aria-current',
			'page',
		);
		await page.setViewportSize({ width: 320, height: 740 });
		await expect(navbarName).toHaveCount(0);
		await mobileMenu.click();
		await expect(dashboardLinks.getByRole('link')).toHaveText(['Events', 'Speakers', 'Venues']);
		await expect(dashboardLinks.getByRole('separator')).toBeVisible();
		await expect(dashboardLinks.locator('ul + hr + p')).toHaveText('Dashboard');
		await expect(navbarName).toBeVisible();
		await dashboardLinks.getByRole('link', { name: 'Venues' }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Venues');
		await expect(navbarName).toHaveCount(0);
		await expect(page.getByText('LivingDocs', { exact: true })).toBeVisible();
		await mobileMenu.click();
		await expect(navbarName).toBeVisible();
		await expect(dashboardLinks.getByRole('link', { name: 'Venues' })).toHaveAttribute(
			'aria-current',
			'page',
		);
		await page.setViewportSize({ width: 1280, height: 800 });
		const venuesHeading = await sectionHeading.boundingBox();
		expect(venuesHeading.x).toBeCloseTo(eventsHeading.x, 0);
		expect(venuesHeading.y).toBeCloseTo(eventsHeading.y, 0);
		expect(venuesHeading.height).toBeCloseTo(eventsHeading.height, 0);

		for (const profileResponse of [
			() => HttpResponse.json({ email }),
			() => HttpResponse.json({ email: 'other@example.test', name: displayName }),
			() => new HttpResponse(null, { status: 503 }),
		]) {
			network.use(http.get(identityUrl, profileResponse));
			const fallback = await requestDashboard(valid);
			expect(fallback.status).toBe(200);
			const fallbackHtml = await fallback.text();
			expect(fallbackHtml).not.toMatch(/class="(?:desktop|mobile)-first-name"/);
			expect(fallbackHtml).not.toContain(email);
			expect(fallbackHtml).not.toContain(displayName);
		}

		network.resetHandlers();
		const { id: futureVenueId } = await db
			.prepare(
				`INSERT INTO venues (title, street, city, google_maps_url)
				 VALUES ('Future Hall', 'Tellstrasse 31', 'Zürich', 'https://maps.google.com/?q=Future+Hall')
				 RETURNING id`,
			)
			.first();
		const { id: pastVenueId } = await db
			.prepare("INSERT INTO venues (title, city) VALUES ('Hall', 'Zürich') RETURNING id")
			.first();
		const { id: pastEventId } = await db
			.prepare(
				`INSERT INTO events (title, starts_at, venue_id, public)
			 VALUES ('Previous Barcamp', unixepoch('2023-07-31T22:30:00Z'), ?, 1)
			 RETURNING id`,
			)
			.bind(pastVenueId)
			.first();
		await db
			.prepare("INSERT INTO polls (day, event_id, voting_open) VALUES ('2023-08-01', ?, 1)")
			.bind(pastEventId)
			.run();
		await db.prepare("INSERT INTO speakers (name) VALUES ('Alex Example'), ('Test Speaker')").run();
		const { id: speakerId, photo_url: photoUrl } = await db
			.prepare(
				`UPDATE speakers SET photo_url = '/dashboard/speaker-photos/' || id,
					company = 'Example Studio', social = 'https://example.com/alex'
				 WHERE name = 'Alex Example' RETURNING id, photo_url`,
			)
			.first();
		await speakerPhotos.put(
			`speakers/${speakerId}`,
			await readFile(new URL('../../public/apple-touch-icon.png', import.meta.url)),
		);
		await db
			.prepare(
				'INSERT INTO talks (event_id, title, speaker_id, allow_photo_publication) SELECT ?1, ?2, id, 1 FROM speakers WHERE name = ?3',
			)
			.bind(pastEventId, 'Building for the web', 'Alex Example')
			.run();
		await db
			.prepare(
				`WITH RECURSIVE numbers(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 12)
				 INSERT INTO talks (event_id, title, speaker_id)
				 SELECT ?1, printf('Talk %02d', n), id FROM numbers CROSS JOIN speakers
				 WHERE name = 'Test Speaker'`,
			)
			.bind(pastEventId)
			.run();
		const pastEventPath = `/dashboard/events/${pastEventId}`;
		const restrictedEvent = await fetch(new URL(pastEventPath, url));
		expect(restrictedEvent.status).toBe(403);
		expect(restrictedEvent.headers.get('cache-control')).toBe('private, no-store');
		expect((await fetch(new URL(`${pastEventPath}/talks`, url))).status).toBe(403);
		expect((await fetch(new URL(photoUrl, url))).status).toBe(403);
		expect((await requestDashboard(valid, `${photoUrl}?w=999`)).status).toBe(400);
		expect((await requestDashboard(valid, `${pastEventPath}/talks`)).status).toBe(204);
		const missingEvent = await requestDashboard(valid, `/dashboard/events/${crypto.randomUUID()}`);
		expect(missingEvent.status).toBe(404);
		expect(await missingEvent.text()).toContain('Event not found');
		await db
			.prepare(
				"INSERT INTO speakers (name) VALUES ('Dana Example'), ('Kim Example'), ('Sam Example')",
			)
			.run();
		await page.goto(new URL('/dashboard/speakers', url).href);
		const speakerGrid = page.getByRole('region', { name: 'Speakers' }).getByRole('list');
		const speakerCards = speakerGrid.getByRole('listitem');
		await expect(speakerCards).toHaveCount(5);
		const alexCard = speakerCards.filter({
			has: page.getByRole('heading', { name: 'Alex Example' }),
		});
		await expect(alexCard.getByText('1 talk', { exact: true })).toBeVisible();
		await expect(alexCard.locator('img')).toHaveAttribute('src', `${photoUrl}?w=128`);
		const testSpeaker = speakerCards.filter({
			has: page.getByRole('heading', { name: 'Test Speaker' }),
		});
		await expect(testSpeaker.getByText('12 talks', { exact: true })).toBeVisible();
		await expect(testSpeaker.locator('img')).toHaveAttribute('src', '/avatar.svg');
		await expect(speakerCards.filter({ hasText: 'Dana Example' })).toContainText('0 talks');
		for (const [width, columns] of [
			[1280, 5],
			[560, 4],
			[320, 3],
		]) {
			await page.setViewportSize({ width, height: 740 });
			const tracks = await speakerGrid.evaluate(
				(grid) => getComputedStyle(grid).gridTemplateColumns,
			);
			expect(tracks.split(' ')).toHaveLength(columns);
			expect(
				await page.locator('body').evaluate((body) => body.scrollWidth - body.clientWidth),
			).toBe(0);
		}
		await test.step('Load more speakers on scroll and recover from a failed request', async () => {
			await db
				.prepare(
					`WITH RECURSIVE numbers(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 60)
					 INSERT INTO speakers (name) SELECT printf('Sample Speaker %02d', n) FROM numbers`,
				)
				.run();
			await page.goto(new URL('/dashboard/speakers', url).href);
			const directory = page.getByRole('region', { name: 'Speakers' });
			const more = directory.getByRole('link', { name: 'Load more speakers' });
			const status = directory.getByRole('status');
			const scrollToEnd = () => page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
			await expect(speakerCards).toHaveCount(30);
			await scrollToEnd();
			await expect(speakerCards).toHaveCount(60);
			await expect(speakerCards.first()).toContainText('Alex Example');

			await page.route(
				(requestUrl) => requestUrl.pathname === '/dashboard/speakers' && requestUrl.search !== '',
				(route) => route.fulfill({ status: 503 }),
				{ times: 1 },
			);
			await scrollToEnd();
			await expect(status).toHaveText('Could not load more speakers. Try again.');
			await expect(speakerCards).toHaveCount(60);
			await more.press('Enter');
			await expect(speakerCards).toHaveCount(65);
			await expect(speakerCards.last()).toContainText('Test Speaker');
			await expect(speakerCards.nth(60).getByRole('link')).toBeFocused();
			await expect(more).toBeHidden();
		});
		await test.step('Open speaker profiles and scroll through assigned talks', async () => {
			const profilePath = `/dashboard/speakers/${speakerId}`;
			expect((await fetch(new URL(profilePath, url))).status).toBe(403);
			const missing = await requestDashboard(valid, `/dashboard/speakers/${crypto.randomUUID()}`);
			expect(missing.status).toBe(404);
			expect(await missing.text()).toContain('Speaker not found');

			await testSpeaker.getByRole('link').click();
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Test Speaker');
			const list = page.getByRole('region', { name: 'Talks assigned to this speaker' });
			await expect(list).toHaveAttribute('data-virtual');
			await expect(list.getByRole('heading', { name: 'Talk 01' })).toBeVisible();
			await expect(list.getByRole('heading', { name: 'Talk 12' })).toHaveCount(0);
			await expect(list.getByText('Building for the web')).toHaveCount(0);
			await list.evaluate((element) => (element.scrollTop = element.scrollHeight));
			const lastTalk = list.getByRole('heading', { name: 'Talk 12' });
			await lastTalk.scrollIntoViewIfNeeded();
			await expect(lastTalk).toBeInViewport();
			await expect(list.getByRole('heading', { name: 'Talk 01' })).toHaveCount(0);

			const back = page
				.getByRole('navigation', { name: 'Breadcrumb' })
				.getByRole('link', { name: 'Speakers' });
			await back.click();
			await alexCard.getByRole('link').press('Enter');
			await expect(page).toHaveURL(new URL(profilePath, url).href);
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alex Example');
			await expect(page.getByText('Example Studio')).toBeVisible();
			await expect(page.getByRole('link', { name: 'https://example.com/alex' })).toHaveAttribute(
				'href',
				'https://example.com/alex',
			);
			await expect(page.locator(`img[src="${photoUrl}?w=128"]`)).toBeVisible();
			await expect(list.getByRole('heading', { name: 'Building for the web' })).toBeVisible();
			expect(
				await page.locator('body').evaluate((body) => body.scrollWidth - body.clientWidth),
			).toBe(0);

			const changePhoto = page.getByRole('link', { name: 'Change photo' });
			await expect(changePhoto).toBeVisible();
			await changePhoto.click();
			await expect(page.getByLabel('Choose photo')).toBeAttached();
			await page.getByRole('link', { name: 'Cancel', exact: true }).click();
			await expect(page).toHaveURL(new URL(profilePath, url).href);

			await back.click();
			await speakerCards.filter({ hasText: 'Dana Example' }).getByRole('link').click();
			await expect(changePhoto).toHaveCount(0);
			await expect(
				page.getByText('No talks have been assigned to this speaker yet.'),
			).toBeVisible();
		});
		await page.setViewportSize({ width: 320, height: 740 });
		await page.goto(new URL('/dashboard/events', url).href);
		const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
		await expect(breadcrumb.getByText('Dashboard', { exact: true })).toBeVisible();
		await expect(breadcrumb.getByRole('link', { name: 'Dashboard' })).toHaveCount(0);
		await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Events');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Events');
		await expect(mobileMenu).toHaveAttribute('aria-expanded', 'false');
		await expect(navbarName).toHaveCount(0);
		await mobileMenu.click();
		await expect(navbarName).toBeVisible();
		await mobileMenu.press('Escape');
		await expect(page.getByText('No Upcoming Events')).toBeVisible();
		expect(await page.locator('body').evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(
			0,
		);
		const createEvent = page.getByRole('link', { name: 'Create Event' });
		const events = page.getByRole('region', { name: 'Events' });
		const rightEdge = (locator) =>
			locator.evaluate((element) => element.getBoundingClientRect().right);
		const buttonBox = await createEvent.boundingBox();
		const eventsBox = await events.boundingBox();
		expect(buttonBox.x + buttonBox.width / 2).toBeCloseTo(eventsBox.x + eventsBox.width / 2, 0);

		await page.setViewportSize({ width: 1280, height: 800 });
		expect(await rightEdge(createEvent)).toBeCloseTo(await rightEdge(events), 0);
		const switcher = page.getByRole('navigation', { name: 'Event views' });
		const switcherBox = await switcher.boundingBox();
		const desktopButtonBox = await createEvent.boundingBox();
		const desktopEventsBox = await events.boundingBox();
		const titleBox = await sectionHeading.boundingBox();
		expect(switcherBox.x + switcherBox.width / 2).toBeCloseTo(
			desktopEventsBox.x + desktopEventsBox.width / 2,
			0,
		);
		expect(switcherBox.y + switcherBox.height / 2).toBeCloseTo(titleBox.y + titleBox.height / 2, 0);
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
		expect(await rightEdge(createEvent)).toBeCloseTo(await rightEdge(events), 0);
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
		await expect(details.getByRole('link', { name: 'Edit event' })).toBeVisible();
		const icons = details.locator('.event-facts svg[aria-hidden="true"]');
		await expect(icons).toHaveCount(3);
		await expect(detailsHeading).toHaveCSS('font-size', '20px');
		const participation = page.getByRole('region', { name: 'Participation controls' });
		await expect(details.getByRole('switch')).toHaveCount(0);
		await expect(participation.getByRole('switch')).toHaveCount(2);
		for (const control of await participation.getByRole('switch').all()) {
			await expect(control.locator('.switch-copy')).toHaveCSS('font-size', '16px');
		}
		for (const [label, setting, value] of [
			['Talk submissions', 'talk_submissions_open', '1'],
			['Voting', 'voting_open', '0'],
		]) {
			const control = participation.getByRole('switch', { name: label });
			const reason = `${label} can’t be changed for past events.`;
			await expect(control).toBeDisabled();
			await expect(control).toHaveAccessibleDescription(reason);
			await control.hover({ position: { x: 16, y: 12 } });
			const tooltip = participation.getByRole('tooltip').filter({ hasText: reason });
			await expect(tooltip).toBeVisible();
			const trigger = await control.boundingBox();
			const popup = await tooltip.boundingBox();
			expect(popup.x - (trigger.x + 16)).toBeCloseTo(8, 0);
			await page.keyboard.press('Escape');
			await expect(tooltip).toBeHidden();
			const response = await page.request.post(new URL(pastEventPath, url).href, {
				headers: { 'Cf-Access-Jwt-Assertion': valid, Origin: url.origin },
				form: { [setting]: value },
			});
			expect(response.status()).toBe(409);
		}
		await detailsHeading.hover();
		await details.getByRole('link', { name: 'Remove event' }).press('Tab');
		await expect(participation.getByRole('tooltip')).toHaveText(
			'Talk submissions can’t be changed for past events.',
		);
		await page.keyboard.press('Escape');
		await expect(participation.getByRole('tooltip')).toHaveCount(0);
		for (const icon of await icons.all()) {
			const { iconCenter, firstLineCenter, iconRight, textLeft } = await icon.evaluate(
				(element) => {
					const iconBox = element.getBoundingClientRect();
					const text = element.closest('dt').nextElementSibling;
					const textBox = text.getBoundingClientRect();
					return {
						iconCenter: iconBox.y + iconBox.height / 2,
						firstLineCenter: textBox.y + parseFloat(getComputedStyle(text).lineHeight) / 2,
						iconRight: iconBox.right,
						textLeft: textBox.left,
					};
				},
			);
			expect(iconCenter).toBeCloseTo(firstLineCenter, 0);
			expect(iconRight).toBeLessThan(textLeft);
		}
		await expect(details.getByText('Visibility', { exact: true })).toHaveClass('visually-hidden');
		await expect(details.getByText('Public', { exact: true })).toBeVisible();
		const talks = page.getByRole('region', { name: 'Talks' });
		await expect(talks.getByRole('heading', { name: 'Talks', level: 2 })).toBeVisible();
		const talkList = talks.getByRole('region', { name: 'Talks assigned to this event' });
		const firstTalk = talkList.getByRole('article').filter({ hasText: 'Building for the web' });
		await expect(firstTalk).toHaveText(/Building for the web.*Alex Example/);
		const talkConsent = firstTalk.getByRole('img', {
			name: 'Do not publish the talk title or speaker name',
		});
		const photoConsent = firstTalk.getByRole('img', { name: 'Do not publish the speaker’s photo' });
		await expect(talkConsent).toBeVisible();
		await expect(photoConsent).toBeHidden();
		const talkActions = firstTalk.locator('.talk-actions');
		const presentedForm = firstTalk.locator('.talk-presented');
		await expect(talkActions).toHaveCSS('opacity', '0');
		await expect(presentedForm).toHaveCSS('opacity', '0');
		await firstTalk.hover();
		await expect(talkActions).toHaveCSS('opacity', '1');
		await expect(presentedForm).toHaveCSS('opacity', '1');
		const uploadPhoto = firstTalk.getByRole('link', { name: 'Change speaker photo' });
		const removeTalk = firstTalk.getByRole('link', { name: 'Remove talk' });
		await expect(uploadPhoto).toBeEnabled();
		await expect(uploadPhoto).toHaveAttribute('title', 'Change speaker photo');
		for (const action of [uploadPhoto, removeTalk]) {
			await expect(action.locator('svg[aria-hidden="true"]')).toBeVisible();
		}
		await page.mouse.move(0, 0);
		await expect(talkActions).toHaveCSS('opacity', '0');
		await expect(presentedForm).toHaveCSS('opacity', '0');
		await removeTalk.focus();
		await expect(talkActions).toHaveCSS('opacity', '1');
		await expect(presentedForm).toHaveCSS('opacity', '1');
		await expect(talkList).toHaveAttribute('data-virtual');
		const avatar = firstTalk.locator('img');
		await expect(avatar).toHaveAttribute('src', `${photoUrl}?w=64`);
		await expect.poll(() => avatar.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
		await expect(
			talkList.getByRole('article').filter({ hasText: 'Talk 01' }).locator('img'),
		).toHaveAttribute('src', '/avatar.svg');
		const variants = await page.evaluate(async (path) => {
			return Promise.all(
				[64, 128, 192].map(async (width) => {
					const response = await fetch(`${path}?w=${width}`);
					const bitmap = await createImageBitmap(await response.blob());
					const dimensions = [bitmap.width, bitmap.height];
					bitmap.close();
					return [response.headers.get('Content-Type'), ...dimensions];
				}),
			);
		}, photoUrl);
		expect(variants).toEqual([
			['image/webp', 64, 64],
			['image/webp', 128, 128],
			['image/webp', 180, 180],
		]);
		const speakerEditPath = `/dashboard/speakers/${speakerId}/edit`;
		const eventPhotoPath = await uploadPhoto.getAttribute('href');
		await test.step('Validate and replace a speaker photo through the dashboard', async () => {
			const photoFormPath = eventPhotoPath;
			expect(new URL(photoFormPath, url).pathname).toBe(speakerEditPath);
			expect((await fetch(new URL(photoFormPath, url))).status).toBe(403);
			const crossOriginUpload = await page.request.post(new URL(photoFormPath, url).href, {
				headers: { 'Cf-Access-Jwt-Assertion': valid, Origin: 'https://example.test' },
				multipart: {
					photo: { name: 'avatar.png', mimeType: 'image/png', buffer: Buffer.alloc(1) },
				},
			});
			expect(crossOriginUpload.status()).toBe(403);

			await firstTalk.hover();
			await uploadPhoto.click();
			await expect(page.getByRole('heading', { name: 'Upload photo' })).toHaveCount(0);
			await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
			const photoBreadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
			expect(
				await photoBreadcrumb
					.getByRole('listitem')
					.evaluateAll((items) => items.map((item) => item.lastElementChild.textContent.trim())),
			).toEqual(['Dashboard', 'Speakers', 'Alex Example', 'Photo']);
			await photoBreadcrumb.getByRole('link', { name: 'Speakers', exact: true }).click();
			await expect(page).toHaveURL(new URL('/dashboard/speakers', url).href);
			await page.goto(new URL(speakerEditPath, url).href);
			await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
			await page.getByRole('link', { name: 'Cancel', exact: true }).click();
			await expect(page).toHaveURL(new URL('/dashboard/speakers', url).href);
			await page.goto(new URL(photoFormPath, url).href);
			await page.getByRole('link', { name: 'Cancel', exact: true }).click();
			await expect(page).toHaveURL(new URL(`${pastEventPath}#talks-heading`, url).href);
			await page.goto(new URL(photoFormPath, url).href);
			const removalPath = await page
				.getByRole('link', { name: 'Remove', exact: true })
				.getAttribute('href');
			await page.goto(new URL(removalPath, url).href);
			await expect(photoBreadcrumb.locator('li > :not([aria-hidden])')).toHaveText([
				'Dashboard',
				'Speakers',
				'Alex Example',
				'Photo',
				'Remove',
			]);
			await photoBreadcrumb.getByRole('link', { name: 'Photo', exact: true }).click();
			await expect(page).toHaveURL(new URL(photoFormPath, url).href);
			await page.setViewportSize({ width: 320, height: 740 });
			expect(
				await page.locator('body').evaluate((body) => body.scrollWidth - body.clientWidth),
			).toBe(0);
			expect(
				await photoBreadcrumb.getByRole('listitem').evaluateAll((items) => {
					const bounds = items.map((item) => item.getBoundingClientRect());
					return bounds.some((item, index) =>
						bounds
							.slice(index + 1)
							.some(
								(other) =>
									item.left < other.right &&
									item.right > other.left &&
									item.top < other.bottom &&
									item.bottom > other.top,
							),
					);
				}),
			).toBe(false);
			const removePhoto = page.getByRole('link', { name: 'Remove', exact: true });
			await expect(removePhoto).toBeVisible();
			expect((await removePhoto.boundingBox()).height).toBeGreaterThanOrEqual(44);
			await removePhoto.click();
			await expect(page.getByRole('heading', { name: 'Remove photo' })).toBeVisible();
			await expect(
				page.getByText('It will be removed from all of this speaker’s talks.', { exact: false }),
			).toBeVisible();
			await page.getByRole('link', { name: 'Cancel' }).click();
			await expect(page).toHaveURL(new URL(`${pastEventPath}#talks-heading`, url).href);
			await page.goto(new URL(photoFormPath, url).href);
			const fileField = page.getByLabel('Choose photo');
			const savePhoto = page.getByRole('button', { name: 'Save', exact: true });
			await fileField.setInputFiles(new URL('../../public/avatar.svg', import.meta.url).pathname);
			await savePhoto.click();
			await expect(page.getByRole('alert')).toHaveText('Choose a JPEG, PNG or WebP image.');
			expect((await requestDashboard(valid, photoUrl)).status).toBe(200);

			const dropZone = page.locator('[data-photo-drop-zone]');
			const png = await readFile(
				new URL('../../public/android-chrome-192x192.png', import.meta.url),
			);
			const makeTransfer = () =>
				page.evaluateHandle((base64) => {
					const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
					const data = new DataTransfer();
					data.items.add(new File([bytes], 'replacement.png', { type: 'image/png' }));
					return data;
				}, png.toString('base64'));
			const transfer = await makeTransfer();
			await dropZone.dispatchEvent('dragenter', { dataTransfer: transfer });
			await expect(dropZone).toHaveAttribute('data-dragging', '');
			await dropZone.dispatchEvent('drop', { dataTransfer: transfer });
			await transfer.dispose();
			await expect(page.locator('[data-photo-name]')).toHaveText('replacement.png');
			await expect(dropZone.locator('[data-selected-photo]')).toBeVisible();
			await expect(dropZone.locator('[data-current-photo]')).toBeHidden();
			await expect(fileField).toBeFocused();
			await savePhoto.click();
			await expect(page).toHaveURL(new URL(`${pastEventPath}?photo=saved#talks-heading`, url).href);
			await expect(talks.getByRole('status')).toHaveText('Speaker photo saved.');
			await page.setViewportSize({ width: 1280, height: 800 });
			const { photo_version: version } = await db
				.prepare('SELECT photo_version FROM speakers WHERE id = ?')
				.bind(speakerId)
				.first();
			expect(version).toMatch(/^[0-9a-f-]{36}$/);
			await expect(avatar).toHaveAttribute('src', `${photoUrl}?v=${version}&w=64`);
			expect((await requestDashboard(valid, photoUrl)).status).toBe(404);
			expect(
				(await requestDashboard(valid, `${photoUrl}?v=${version}&w=64`)).headers.get(
					'content-type',
				),
			).toBe('image/webp');
			expect(await speakerPhotos.head(`speakers/${speakerId}/${version}`)).not.toBeNull();
		});
		await test.step('Save a photo from speaker details and return to the profile', async () => {
			const profilePath = `/dashboard/speakers/${speakerId}`;
			await page.goto(new URL(profilePath, url).href);
			await page.getByRole('link', { name: 'Change photo' }).click();
			await page
				.getByLabel('Choose photo')
				.setInputFiles(
					new URL('../../public/android-chrome-192x192.png', import.meta.url).pathname,
				);
			await page.getByRole('button', { name: 'Save', exact: true }).click();
			await expect(page).toHaveURL(new URL(`${profilePath}?photo=saved`, url).href);
			await expect(page.getByRole('status')).toHaveText('Speaker photo saved.');
			await page.goto(new URL(pastEventPath, url).href);
		});
		await db
			.prepare('UPDATE talks SET allow_photo_publication = 0 WHERE speaker_id = ?')
			.bind(speakerId)
			.run();
		const { photo_version: replacedVersion } = await db
			.prepare('SELECT photo_version FROM speakers WHERE id = ?')
			.bind(speakerId)
			.first();
		expect((await requestDashboard(valid, `${photoUrl}?v=${replacedVersion}`)).status).toBe(404);
		expect((await requestDashboard(valid, eventPhotoPath)).status).toBe(403);
		expect((await requestDashboard(valid, speakerEditPath)).status).toBe(403);
		await test.step('Remove the saved photo after publication consent is revoked', async () => {
			await page.reload();
			await expect(talkConsent).toBeVisible();
			await expect(photoConsent).toBeVisible();
			await firstTalk.hover();
			await firstTalk.getByRole('link', { name: 'Manage photo' }).click();
			const removePhoto = page.getByRole('link', { name: 'Remove photo' });
			const removePath = await removePhoto.getAttribute('href');
			expect((await fetch(new URL(removePath, url))).status).toBe(403);
			const staleRemoval = await page.request.post(new URL(removePath, url).href, {
				headers: { 'Cf-Access-Jwt-Assertion': valid, Origin: url.origin },
				form: { confirm: speakerId },
			});
			expect(staleRemoval.status()).toBe(409);
			expect(await speakerPhotos.head(`speakers/${speakerId}/${replacedVersion}`)).not.toBeNull();
			await removePhoto.click();
			await page.getByRole('button', { name: 'Remove photo' }).click();
			await expect(page).toHaveURL(
				new URL(`${pastEventPath}?photo=removed#talks-heading`, url).href,
			);
			await expect(talks.getByRole('status')).toHaveText('Speaker photo removed.');
			await expect(avatar).toHaveAttribute('src', '/avatar.svg');
			expect(await speakerPhotos.head(`speakers/${speakerId}/${replacedVersion}`)).toBeNull();
			expect(
				await db
					.prepare('SELECT photo_url, photo_version FROM speakers WHERE id = ?')
					.bind(speakerId)
					.first(),
			).toEqual({ photo_url: null, photo_version: null });
			expect((await requestDashboard(valid, removePath)).status).toBe(404);
		});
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
		await test.step('Record or undo a presentation on a past event', async () => {
			const card = talkList
				.getByRole('article')
				.filter({ has: page.getByRole('heading', { name: 'Talk 12', exact: true }) });
			const presented = card.getByRole('switch', { name: 'Presented' });
			const defaultBackground = await card.evaluate(
				(element) => getComputedStyle(element).backgroundColor,
			);
			await expect(presented).toHaveAccessibleDescription('Talk 12');
			await expect(presented).not.toBeChecked();
			await presented.press('Space');
			await expect(presented).toBeChecked();
			await page.reload();
			await expect(presented).toBeChecked();
			await expect(card).not.toHaveCSS('background-color', defaultBackground);
			await card.hover();
			await presented.click();
			await expect(presented).not.toBeChecked();
			await expect(card).toHaveCSS('background-color', defaultBackground);
		});
		const eventsCrumb = breadcrumb.getByRole('link', { name: 'Events' });
		await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Previous Barcamp');
		await expect(breadcrumb.getByText('Dashboard', { exact: true })).toBeVisible();
		await expect(breadcrumb.getByRole('link', { name: 'Dashboard' })).toHaveCount(0);
		await eventsCrumb.click();
		await expect(page).toHaveURL(new URL('/dashboard/events?events=past#events-heading', url).href);
		await switcher.getByRole('link', { name: 'Upcoming' }).click();
		await expect(page.getByText('Previous Barcamp')).toHaveCount(0);

		await switcher.getByRole('link', { name: 'Past' }).click();
		await createEvent.click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Create Event');
		await expect(navbarName).toBeVisible();
		await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Create');
		await eventsCrumb.click();
		await expect(page).toHaveURL(new URL('/dashboard/events#events-heading', url).href);
		await createEvent.click();
		const actions = page.locator('.form-actions');
		const createSubmit = page.getByRole('button', { name: 'Create event' });
		expect(await rightEdge(createSubmit)).toBeCloseTo(await rightEdge(actions), 0);
		await expect(page.getByLabel('Visibility')).toHaveValue('0');
		await expect(page.getByRole('link', { name: 'Cancel' })).toHaveCSS(
			'text-decoration-line',
			'none',
		);
		await page.setViewportSize({ width: 320, height: 740 });
		await expect(actions).toHaveCSS('justify-content', 'center');
		expect(await page.locator('body').evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(
			0,
		);
		await page.getByLabel('Event title').fill('Future Barcamp');
		await page.getByLabel('Venue').selectOption({ label: 'Future Hall · Tellstrasse 31, Zürich' });
		await page.getByLabel('Start date and time').fill('2099-01-15T00:30');
		await createSubmit.click();
		const upcomingEvent = events.getByRole('listitem').filter({ hasText: 'Future Barcamp' });
		const upcomingTitle = upcomingEvent.getByRole('heading', { name: 'Future Barcamp' });
		await expect(upcomingTitle).toBeVisible();
		await expect(upcomingEvent.locator('time')).toHaveText(['15 Jan 2099', '00:30']);
		await expect(upcomingEvent.getByText('Future Hall · Tellstrasse 31, Zürich')).toBeVisible();
		await expect(upcomingEvent.locator('svg[aria-hidden="true"]')).toBeVisible();
		expect(await rightEdge(upcomingEvent.locator('time').first())).toBeLessThan(
			(await upcomingTitle.boundingBox()).x,
		);
		expect(await page.locator('body').evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(
			0,
		);
		await expect(page.getByText('Draft', { exact: true })).toBeVisible();
		for (const width of [320, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			const { dateTop, dotTop, cardTop } = await upcomingEvent.evaluate((row) => ({
				dateTop: row.querySelector('.event-date span').getBoundingClientRect().top,
				dotTop: row.getBoundingClientRect().top + parseFloat(getComputedStyle(row, '::after').top),
				cardTop: row.querySelector('.event-details').getBoundingClientRect().top,
			}));
			expect(dateTop).toBeCloseTo(cardTop, 0);
			expect(dotTop).toBeCloseTo(cardTop, 0);
		}
		expect(await rightEdge(createEvent)).toBeCloseTo(await rightEdge(events), 0);
		const draft = await db
			.prepare('SELECT id, public, starts_at, venue_id FROM events WHERE title = ?')
			.bind('Future Barcamp')
			.first();
		expect(draft).toMatchObject({
			public: 0,
			starts_at: Date.parse('2099-01-14T23:30Z') / 1000,
			venue_id: futureVenueId,
		});
		const poll = await db
			.prepare('SELECT id, day, voting_open FROM polls WHERE event_id = ?')
			.bind(draft.id)
			.first();
		expect(poll).toMatchObject({ day: '2099-01-15', voting_open: 0 });

		const postDraft = (request_id, title, venue_id = futureVenueId) =>
			page.request.post(new URL('/dashboard/events?create=1', url).href, {
				headers: { 'Cf-Access-Jwt-Assertion': valid, Origin: url.origin },
				form: {
					request_id,
					title,
					venue_id,
					starts_at: '2099-01-15T00:30',
				},
				maxRedirects: 0,
			});
		expect((await postDraft(draft.id, 'Future Barcamp')).status()).toBe(303);
		const invalidVenue = await postDraft(crypto.randomUUID(), 'Invalid venue', crypto.randomUUID());
		expect(invalidVenue.status()).toBe(400);
		expect(await invalidVenue.text()).toContain('Select an available venue.');
		const conflictId = crypto.randomUUID();
		const conflict = await postDraft(conflictId, 'Same-day Barcamp');
		expect(conflict.status()).toBe(409);
		expect(await conflict.text()).toContain('A poll already exists for this date.');
		expect(
			await db.prepare('SELECT id FROM events WHERE id = ?').bind(conflictId).first(),
		).toBeNull();
		const publicEventId = crypto.randomUUID();
		const publicEvent = await page.request.post(new URL('/dashboard/events?create=1', url).href, {
			headers: { 'Cf-Access-Jwt-Assertion': valid, Origin: url.origin },
			form: {
				request_id: publicEventId,
				title: 'Public Barcamp',
				venue_id: futureVenueId,
				starts_at: '2023-08-02T00:30',
				public: '1',
			},
			maxRedirects: 0,
		});
		expect(publicEvent.status()).toBe(303);
		expect(
			await db.prepare('SELECT public FROM events WHERE id = ?').bind(publicEventId).first(),
		).toEqual({ public: 1 });
		await expect(events.getByRole('switch')).toHaveCount(0);
		await page.setViewportSize({ width: 320, height: 740 });
		await upcomingEvent.getByRole('link', { name: 'Future Barcamp' }).press('Enter');
		await expect(page).toHaveURL(new URL(`/dashboard/events/${draft.id}`, url).href);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Future Barcamp');
		await expect(navbarName).toHaveCount(0);
		await mobileMenu.click();
		await expect(navbarName).toBeVisible();
		await mobileMenu.press('Escape');
		await expect(page.getByText('Future Hall')).toBeVisible();
		await expect(page.getByText('Tellstrasse 31, Zürich')).toBeVisible();
		await expect(page.getByText('Draft', { exact: true })).toBeVisible();
		await expect(talks.getByText('No talks have been assigned to this event yet.')).toBeVisible();
		const votingResults = talks.getByRole('link', { name: 'Voting results' });
		await expect(votingResults).toBeHidden();
		await expect(talks.getByText('Building for the web')).toHaveCount(0);
		expect(await page.locator('body').evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(
			0,
		);

		const draftVisibility = details.getByText('Draft', { exact: true });
		const publicVisibility = details.getByText('Public', { exact: true });
		const editVisibility = page.getByLabel('Visibility');
		const submissions = participation.getByRole('switch', { name: 'Talk submissions' });
		const submissionsLabel = submissions.locator('.switch-copy');
		const dateLine = details.locator('.event-facts dd').first();
		await expect(submissionsLabel).toHaveCSS(
			'line-height',
			await dateLine.evaluate((element) => getComputedStyle(element).lineHeight),
		);
		const voting = participation.getByRole('switch', { name: 'Voting' });
		await expect(voting).toBeEnabled();
		await expect(voting).not.toBeChecked();
		for (const width of [320, 831, 832, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			const submissionsBox = await submissions.boundingBox();
			const votingBox = await voting.boundingBox();
			expect(submissionsBox.x).toBeCloseTo(votingBox.x, 0);
			expect(submissionsBox.y + submissionsBox.height).toBeLessThan(votingBox.y);
			const startBox = await dateLine.boundingBox();
			const submissionsLabelBox = await submissionsLabel.boundingBox();
			const venueBox = await details.locator('.event-facts dd').nth(1).boundingBox();
			const visibilityValue = await draftVisibility.boundingBox();
			expect(visibilityValue.x).toBeCloseTo(venueBox.x, 0);
			expect(visibilityValue.y).toBeGreaterThan(venueBox.y + venueBox.height);
			const detailsBox = await details.boundingBox();
			const participationBox = await participation.boundingBox();
			const talksBox = await talks.boundingBox();
			const detailsHeader = await details.locator('header').boundingBox();
			const participationHeader = await participation.locator('header').boundingBox();
			expect(detailsHeader.y - detailsBox.y).toBeCloseTo(
				participationHeader.y - participationBox.y,
				0,
			);
			expect(startBox.y - (detailsHeader.y + detailsHeader.height)).toBeCloseTo(
				submissionsLabelBox.y - (participationHeader.y + participationHeader.height),
				0,
			);
			for (const control of [submissions, voting]) {
				const track = await control.locator('.switch-track').boundingBox();
				const copy = await control.locator('.switch-copy').boundingBox();
				expect(copy.x).toBeCloseTo(participationHeader.x, 0);
				expect(track.x + track.width).toBeCloseTo(
					participationHeader.x + participationHeader.width,
					0,
				);
				expect(track.y + track.height / 2).toBeCloseTo(copy.y + copy.height / 2, 0);
			}
			if (width >= 832) {
				expect(detailsHeader.height).toBeCloseTo(participationHeader.height, 0);
				expect(detailsBox.y).toBeCloseTo(participationBox.y, 0);
				expect(detailsBox.height).toBeCloseTo(participationBox.height, 0);
				expect(detailsBox.x + detailsBox.width).toBeLessThan(participationBox.x);
			} else {
				expect(detailsBox.y + detailsBox.height).toBeLessThan(participationBox.y);
			}
			expect(participationBox.y + participationBox.height).toBeLessThan(talksBox.y);
		}
		await expect(submissions).not.toBeChecked();
		await submissions.press('Space');
		await expect(submissions).toBeChecked();
		await expect(draftVisibility).toBeVisible();
		const visibilityPost = await page.request.post(page.url(), {
			headers: { 'Cf-Access-Jwt-Assertion': valid, Origin: url.origin },
			form: { public: '1' },
		});
		expect(visibilityPost.status()).toBe(400);
		await details.getByRole('link', { name: 'Edit event' }).click();
		await expect(editVisibility).toHaveValue('0');
		await editVisibility.selectOption({ label: 'Public' });
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(publicVisibility).toBeVisible();
		await expect(submissions).toBeChecked();
		expect(await (await fetch(url)).text()).toContain('https://maps.google.com/?q=Future+Hall');
		const votePage = new URL(`/vote?poll=${poll.id}`, url);
		await voting.press('Space');
		await expect(voting).toBeChecked();
		expect(await (await fetch(votePage)).text()).toContain('There are no talks to vote for yet.');
		await voting.click();
		await expect(voting).not.toBeChecked();
		const closedVoting = await page.context().newPage();
		await closedVoting.goto(votePage.href);
		await expect(closedVoting.getByRole('heading', { name: 'Voting has closed' })).toBeVisible();
		const closedIconSize = await closedVoting.locator('.confirmation svg').boundingBox();
		await closedVoting.close();
		expect(
			await db
				.prepare('SELECT voting_open FROM polls WHERE event_id = ?')
				.bind(pastEventId)
				.first(),
		).toEqual({ voting_open: 1 });
		await expect(publicVisibility).toBeVisible();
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
		await expect(votingResults).toBeHidden();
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
				allow_photo_publication: '1',
				'cf-turnstile-response': `test-${submissionKey}`,
			},
		});
		expect(created.status()).toBe(201);
		await broadcast;
		await expect(talks.getByRole('heading', { name: talkTitle })).toBeVisible({ timeout: 10_000 });
		await expect(talks.getByText('Live Speaker')).toBeVisible();
		await expect(talks.getByText('No talks have been assigned to this event yet.')).toBeHidden();
		await expect(votingResults).toBeVisible();
		await expect(votingResults).toHaveAttribute('href', `/vote/results?poll=${poll.id}`);
		await test.step('Refresh the presented switch on the live event', async () => {
			const [{ id: talkId }] = await (await requestDashboard(valid, liveTalksPath)).json();
			const card = talks.getByRole('article').filter({ hasText: talkTitle });
			const presented = card.getByRole('switch', { name: 'Presented' });
			const defaultBackground = await card.evaluate(
				(element) => getComputedStyle(element).backgroundColor,
			);
			const eventPath = `/dashboard/events/${draft.id}`;
			await expect(presented).not.toBeChecked();
			const postStatus = (path, value) =>
				page.request.post(new URL(path, url).href, {
					headers: { 'Cf-Access-Jwt-Assertion': valid, Origin: url.origin },
					form: { talk_id: talkId, presented: value },
					maxRedirects: 0,
				});
			expect((await postStatus(pastEventPath, '1')).status()).toBe(404);
			expect((await postStatus(eventPath, '2')).status()).toBe(400);
			expect((await postStatus(eventPath, '1')).status()).toBe(303);
			await expect(presented).toBeChecked({ timeout: 10_000 });
			await expect(card).not.toHaveCSS('background-color', defaultBackground);
		});
		for (const width of [320, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			const headingBox = await talks
				.getByRole('heading', { name: 'Talks', exact: true })
				.boundingBox();
			const buttonBox = await votingResults.boundingBox();
			expect(buttonBox.x).toBeGreaterThan(headingBox.x + headingBox.width);
			expect(buttonBox.y + buttonBox.height / 2).toBeCloseTo(
				headingBox.y + headingBox.height / 2,
				0,
			);
		}

		await test.step('Show a photo on today’s talk only after the speaker has a past talk', async () => {
			const { id } = await db
				.prepare("SELECT id FROM speakers WHERE name = 'Live Speaker'")
				.first();
			const [firstTalk] = await (await requestDashboard(valid, liveTalksPath)).json();
			expect(firstTalk.speaker_photo_url).toBeNull();
			const source = new URLSearchParams({ eventId: draft.id, talkId: firstTalk.id });
			const livePhotoForm = `/dashboard/speakers/${id}/edit?${source}`;
			expect((await requestDashboard(valid, livePhotoForm)).status).toBe(403);
			const liveCard = talks.getByRole('article').filter({ hasText: talkTitle });
			await expect(
				liveCard.getByRole('img', { name: 'Do not publish the talk title or speaker name' }),
			).toBeVisible();
			await expect(
				liveCard.getByRole('img', { name: 'Do not publish the speaker’s photo' }),
			).toBeHidden();
			const avatar = liveCard.locator('img');
			await expect(avatar).toHaveAttribute('src', '/avatar.svg');
			const photoBytes = await readFile(
				new URL('../../public/apple-touch-icon.png', import.meta.url),
			);
			const upload = () =>
				page.request.post(new URL(livePhotoForm, url).href, {
					headers: { 'Cf-Access-Jwt-Assertion': valid, Origin: url.origin },
					multipart: {
						photo: { name: 'avatar.png', mimeType: 'image/png', buffer: photoBytes },
					},
					maxRedirects: 0,
				});
			expect((await upload()).status()).toBe(403);

			await db
				.prepare('INSERT INTO talks (event_id, title, speaker_id) VALUES (?, ?, ?)')
				.bind(pastEventId, 'A previous talk', id)
				.run();
			const uploadPage = await page.context().newPage();
			try {
				await uploadPage.setViewportSize({ width: 320, height: 740 });
				const response = await uploadPage.goto(new URL(livePhotoForm, url).href);
				expect(response.status()).toBe(200);
				const emptyDropZone = uploadPage.locator('[data-photo-drop-zone]');
				await expect(emptyDropZone.getByText('or drag it here')).toBeVisible();
				const box = await emptyDropZone.boundingBox();
				const pageWidth = await uploadPage.locator('body').evaluate((body) => body.clientWidth);
				expect(box.width).toBeCloseTo(box.height, 0);
				expect(box.x + box.width / 2).toBeCloseTo(pageWidth / 2, 0);
			} finally {
				await uploadPage.close();
			}
			expect((await upload()).status()).toBe(303);
			const [returningTalk] = await (await requestDashboard(valid, liveTalksPath)).json();
			expect(returningTalk.speaker_photo_url).toContain(`/dashboard/speaker-photos/${id}?v=`);
			await expect(avatar).toHaveAttribute('src', `${returningTalk.speaker_photo_url}&w=64`);
			await expect(liveCard.getByRole('link', { name: 'Change speaker photo' })).toHaveAttribute(
				'href',
				livePhotoForm,
			);
		});

		await test.step('Confirm talk removal and refresh the live list', async () => {
			const talk = await db
				.prepare('SELECT id, speaker_id FROM talks WHERE event_id = ? AND title = ?')
				.bind(draft.id, talkTitle)
				.first();
			const removalPath = `${liveTalksPath}/${talk.id}/remove`;
			const liveCard = talks.getByRole('article').filter({ hasText: talkTitle });
			await expect(liveCard.getByRole('link', { name: 'Remove talk' })).toHaveAttribute(
				'href',
				removalPath,
			);
			expect((await fetch(new URL(removalPath, url))).status).toBe(403);
			expect(
				(await requestDashboard(valid, `${pastEventPath}/talks/${talk.id}/remove`)).status,
			).toBe(404);
			const invalid = await page.request.post(new URL(removalPath, url).href, {
				headers: { 'Cf-Access-Jwt-Assertion': valid, Origin: url.origin },
				form: { confirm: crypto.randomUUID() },
			});
			expect(invalid.status()).toBe(400);
			await db
				.prepare('INSERT INTO votes (poll_id, voter_hash, talk_id) VALUES (?, ?, ?)')
				.bind(poll.id, 'b'.repeat(64), talk.id)
				.run();

			const removalPage = await page.context().newPage();
			try {
				const eventPath = `/dashboard/events/${draft.id}`;
				await removalPage.goto(new URL(removalPath, url).href);
				await expect(removalPage.getByRole('heading', { name: 'Remove talk' })).toBeVisible();
				const removalTrail = removalPage.getByRole('navigation', { name: 'Breadcrumb' });
				await expect(removalTrail.locator('li > :not([aria-hidden])')).toHaveText([
					'Dashboard',
					'Events',
					'Future Barcamp',
					talkTitle,
					'Remove',
				]);
				await expect(removalTrail.getByRole('link', { name: 'Future Barcamp' })).toHaveAttribute(
					'href',
					eventPath,
				);
				await expect(removalPage.getByText(`Permanently remove ${talkTitle}?`)).toBeVisible();
				await removalPage.getByRole('link', { name: 'Cancel' }).click();
				await expect(removalPage).toHaveURL(new URL(eventPath, url).href);
				await expect(removalPage.getByRole('heading', { name: talkTitle })).toBeVisible();
				const card = removalPage.getByRole('article').filter({ hasText: talkTitle });
				await card.hover();
				await card.getByRole('link', { name: 'Remove talk' }).click();
				await removalPage.getByRole('button', { name: 'Remove talk' }).click();
				await expect(removalPage).toHaveURL(new URL(eventPath, url).href);
				await expect(
					talks.getByText('No talks have been assigned to this event yet.'),
				).toBeVisible();
				await expect(votingResults).toBeHidden();
				expect(
					await db.prepare('SELECT 1 FROM votes WHERE talk_id = ?').bind(talk.id).first(),
				).toBeNull();
				expect((await requestDashboard(valid, removalPath)).status).toBe(404);
			} finally {
				await removalPage.close();
			}
			await db
				.prepare('INSERT INTO talks (event_id, title, speaker_id) VALUES (?, ?, ?)')
				.bind(draft.id, 'Another talk for this event', talk.speaker_id)
				.run();
		});

		await submissions.click();
		await expect(submissions).not.toBeChecked();
		await expect(publicVisibility).toBeVisible();
		expect(await (await fetch(submitTalkPage)).text()).toContain('Talk submissions are closed');

		await test.step('Edit the event, then confirm removal with its poll, talks, and votes', async () => {
			const draftPath = `/dashboard/events/${draft.id}`;
			const editEvent = details.getByRole('link', { name: 'Edit event' });
			const removeEvent = details.getByRole('link', { name: 'Remove event' });
			const calendar = details.locator('.event-facts svg').first();
			const calendarSize = await calendar.boundingBox();
			for (const action of [editEvent, removeEvent]) {
				const icon = action.locator('svg[aria-hidden="true"]');
				await expect(icon).toBeVisible();
				await expect(icon).toHaveCSS('width', `${calendarSize.width}px`);
				await expect(icon).toHaveCSS('height', `${calendarSize.height}px`);
				await expect(action).toHaveText('');
			}
			for (const width of [1280, 320]) {
				await page.setViewportSize({ width, height: 740 });
				const edit = await editEvent.boundingBox();
				const remove = await removeEvent.boundingBox();
				const start = await details.locator('.event-facts dd').first().boundingBox();
				expect(edit.y).toBeCloseTo(remove.y, 0);
				expect(edit.x + edit.width).toBeLessThan(remove.x);
				expect(start.y - (edit.y + edit.height)).toBeCloseTo(16, 0);
			}
			await editEvent.click();
			await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Edit');
			await expect(breadcrumb.getByRole('link', { name: 'Future Barcamp' })).toHaveAttribute(
				'href',
				draftPath,
			);
			await expect(page.getByLabel('Event title')).toHaveValue('Future Barcamp');
			await expect(editVisibility).toHaveValue('1');
			await editVisibility.selectOption({ label: 'Draft' });
			const venue = page.getByLabel('Venue');
			await expect(venue).toHaveValue(futureVenueId);
			await venue.selectOption(pastVenueId);
			await page.getByLabel('Event title').fill('Rescheduled Barcamp');
			await page.getByLabel('Start date and time').fill('2023-08-01T19:00');
			await page.getByRole('button', { name: 'Save changes' }).click();
			await expect(page.getByRole('alert')).toContainText('A poll already exists for this date.');
			await expect(venue).toHaveValue(pastVenueId);
			await expect(editVisibility).toHaveValue('0');
			expect(
				await db.prepare('SELECT title, public FROM events WHERE id = ?').bind(draft.id).first(),
			).toEqual({ title: 'Future Barcamp', public: 1 });
			await page.getByLabel('Start date and time').fill('2099-02-20T19:00');
			await page.getByRole('button', { name: 'Save changes' }).click();
			await expect(page).toHaveURL(new URL(draftPath, url).href);
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rescheduled Barcamp');
			await expect(draftVisibility).toBeVisible();
			await expect(details.locator('time')).toHaveText(/20 February 2099.*19:00/);
			expect(
				await db.prepare('SELECT venue_id FROM events WHERE id = ?').bind(draft.id).first(),
			).toEqual({ venue_id: pastVenueId });
			expect(await db.prepare('SELECT day FROM polls WHERE id = ?').bind(poll.id).first()).toEqual({
				day: '2099-02-20',
			});

			const talk = await db
				.prepare('SELECT id FROM talks WHERE event_id = ?')
				.bind(draft.id)
				.first();
			await db
				.prepare('INSERT INTO votes (poll_id, voter_hash, talk_id) VALUES (?, ?, ?)')
				.bind(poll.id, 'a'.repeat(64), talk.id)
				.run();
			await editEvent.click();
			await page.getByLabel('Start date and time').fill('2099-02-21T19:00');
			await page.getByRole('button', { name: 'Save changes' }).click();
			await expect(page.getByRole('alert')).toContainText('This event has recorded votes.');
			await page.getByRole('link', { name: 'Cancel' }).click();

			const trashPath = await removeEvent.locator('svg path').getAttribute('d');
			await removeEvent.click();
			const removal = page.getByRole('main');
			await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Remove');
			await expect(breadcrumb.getByRole('link', { name: 'Rescheduled Barcamp' })).toHaveAttribute(
				'href',
				draftPath,
			);
			await expect(removal).toHaveCSS('align-content', 'center');
			await expect(removal).toHaveCSS('justify-items', 'center');
			const removalIcon = removal.locator('.confirmation svg[aria-hidden="true"]');
			await expect(removalIcon.locator('circle')).toBeVisible();
			await expect(removalIcon.locator('path')).toHaveAttribute('d', trashPath);
			await expect(removalIcon).toHaveCSS('width', `${closedIconSize.width}px`);
			await expect(removalIcon).toHaveCSS('height', `${closedIconSize.height}px`);
			await expect(removalIcon).toHaveCSS(
				'color',
				await removal
					.getByRole('button', { name: 'Remove event' })
					.evaluate((button) => getComputedStyle(button).backgroundColor),
			);
			await expect(
				page.getByText('Permanently remove Rescheduled Barcamp?', { exact: false }),
			).toBeVisible();
			await page.getByRole('link', { name: 'Cancel' }).click();
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rescheduled Barcamp');
			await removeEvent.click();
			await page.getByRole('button', { name: 'Remove event' }).click();
			await expect(page).toHaveURL(new URL('/dashboard/events', url).href);
			await expect(events.getByText('Rescheduled Barcamp')).toHaveCount(0);
			expect((await requestDashboard(valid, draftPath)).status).toBe(404);
			for (const [table, id] of [
				['polls', poll.id],
				['talks', talk.id],
			]) {
				expect(
					await db.prepare(`SELECT id FROM ${table} WHERE id = ?`).bind(id).first(),
				).toBeNull();
			}
			expect(
				await db.prepare('SELECT 1 FROM votes WHERE poll_id = ?').bind(poll.id).first(),
			).toBeNull();
		});

		await test.step('Show a centered outcome when the event cannot be loaded', async () => {
			await db.prepare('ALTER TABLE events RENAME TO unavailable_events').run();
			const response = await page.goto(new URL(pastEventPath, url).href);
			expect(response.status()).toBe(503);
			const main = page.getByRole('main');
			await expect(main.getByRole('heading', { level: 1 })).toHaveText('Event unavailable');
			await expect(main).toHaveCSS('align-content', 'center');
			await expect(main).toHaveCSS('justify-items', 'center');
			await expect(main.getByRole('link', { name: 'Try again' })).toHaveCount(0);
			await expect(eventsCrumb).toHaveAttribute('href', '/dashboard/events#events-heading');
		});
	} finally {
		network.close();
		await worker.close();
	}
});
