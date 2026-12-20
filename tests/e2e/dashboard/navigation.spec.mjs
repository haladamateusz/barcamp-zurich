import { expect } from '@playwright/test';
import { test } from '../fixtures/dashboard.mjs';
import { addPollTalks, addUpcomingEvent, openPoll, skipFonts } from '../fixtures/helpers.mjs';

test('moves authenticated bookmarks to Solid and keeps legacy read endpoints working', async ({
	page,
	worker,
}) => {
	const { dashboard: dash, url, db, token } = worker;
	const headers = { 'Cf-Access-Jwt-Assertion': token };

	const { id: pollId } = await openPoll(db);
	const [talkId] = await addPollTalks(db, pollId, 'A talk for the redirect test');
	const { event_id: eventId, speaker_id: speakerId } = await db
		.prepare('SELECT event_id, speaker_id FROM talks WHERE id = ?')
		.bind(talkId)
		.first();
	const eventPath = `/events/${eventId}`;
	const speakerPath = `/speakers/${speakerId}`;

	expect((await page.request.get(new URL('/dashboard', url).href)).status()).toBe(403);
	for (const [legacy, target] of [
		['/', '/events'],
		['?events=past', '/events?events=past'],
		['/events?create=1', '/events/new'],
		['/events?create=1&events=past', '/events/new?events=past'],
		[`${eventPath}/?photo=saved`, `${eventPath}?photo=saved`],
		[`${eventPath}/edit`, `${eventPath}/edit`],
		[`${eventPath}/remove`, `${eventPath}/remove`],
		[`${eventPath}/talks/${talkId}/remove`, `${eventPath}/talks/${talkId}/remove`],
		['/speakers', '/speakers'],
		[speakerPath, speakerPath],
		[`${speakerPath}/edit?from=profile`, `${speakerPath}/edit?from=profile`],
		[`${speakerPath}/edit/remove`, `${speakerPath}/edit/remove`],
		['/venues/', '/venues'],
	]) {
		const response = await page.request.get(new URL(`/dashboard${legacy}`, url).href, {
			headers,
			maxRedirects: 0,
		});
		expect(response.status(), legacy).toBe(307);
		expect(response.headers()['location']).toBe(new URL(target, dash).href);
		expect(response.headers()['cache-control']).toBe('private, no-store');
	}

	const head = await page.request.head(new URL('/dashboard/venues', url).href, {
		headers,
		maxRedirects: 0,
	});
	expect(head.status()).toBe(307);
	expect(head.headers()['location']).toBe(new URL('/venues', dash).href);

	const retiredForm = await page.request.post(new URL(`/dashboard${eventPath}`, url).href, {
		headers: { ...headers, Origin: url.origin },
		form: { talk_id: talkId, presented: '1' },
		maxRedirects: 0,
	});
	expect(retiredForm.status()).toBe(405);
	expect(retiredForm.headers()['allow']).toBe('GET, HEAD');
	const talks = await page.request.get(new URL(`/dashboard${eventPath}/talks`, url).href, {
		headers,
	});
	expect(talks.status()).toBe(200);
	expect(await talks.json()).toEqual([expect.objectContaining({ id: talkId, presented: 0 })]);
	const photo = await page.request.get(
		new URL(`/dashboard/speaker-photos/${speakerId}`, url).href,
		{ headers, maxRedirects: 0 },
	);
	expect(photo.status()).toBe(404);

	await page.context().setExtraHTTPHeaders(headers);
	await skipFonts(page);
	await page.goto(new URL(`/dashboard${eventPath}?photo=saved#talks-heading`, url).href);
	await expect(page).toHaveURL(new URL(`${eventPath}?photo=saved#talks-heading`, dash).href);
	await expect(page.getByRole('heading', { name: 'Talks', exact: true })).toBeFocused();
	await expect(page.getByRole('status')).toHaveText('Speaker photo saved.');
});

test('keeps the selected event view when an earlier request is delayed', async ({
	page,
	worker,
}) => {
	const { dashboard, db, token } = worker;
	await addUpcomingEvent(db, 'Upcoming Barcamp', '2099-03-01T17:00:00Z');
	await addUpcomingEvent(db, 'Past Barcamp', '2020-03-01T17:00:00Z');
	const upcomingUrl = new URL('/events', dashboard).href;
	const pastUrl = new URL('/events?events=past', dashboard).href;
	const upcomingApi = new URL('/api/events?events=upcoming', dashboard).href;
	const selectedView = page
		.getByRole('navigation', { name: 'Event views' })
		.locator('[aria-current="page"]');
	const upcomingEvent = page.getByRole('link', { name: 'Upcoming Barcamp', exact: true });
	const pastEvent = page.getByRole('link', { name: 'Past Barcamp', exact: true });

	await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	await skipFonts(page);
	const delayed = Promise.withResolvers();
	await page.route(upcomingApi, (route) => delayed.resolve(route), { times: 1 });
	await page.goto(upcomingUrl);
	const upcomingRequest = await delayed.promise;
	const response = await page.request.get(upcomingApi, {
		headers: { 'Cf-Access-Jwt-Assertion': token },
	});
	expect(response.ok()).toBe(true);

	const abandoned = page.waitForEvent('requestfailed', (request) => request.url() === upcomingApi);
	await expect(selectedView).toHaveText('Upcoming');
	await page.getByRole('link', { name: 'Past', exact: true }).click();
	await expect(pastEvent).toBeVisible();
	await upcomingRequest.fulfill({ response });
	await abandoned;
	await expect(page).toHaveURL(pastUrl);
	await expect(selectedView).toHaveText('Past');
	await expect(pastEvent).toBeVisible();
	await expect(upcomingEvent).toHaveCount(0);

	await page.goBack();
	await expect(page).toHaveURL(upcomingUrl);
	await expect(selectedView).toHaveText('Upcoming');
	await expect(upcomingEvent).toBeVisible();
	await expect(pastEvent).toHaveCount(0);
});

test('replays the staggered timeline entrance when switching event views', async ({
	page,
	worker,
}) => {
	const { dashboard, db, token } = worker;
	await addUpcomingEvent(db, 'First upcoming event', '2099-03-01T17:00:00Z');
	await addUpcomingEvent(db, 'Second upcoming event', '2099-03-02T17:00:00Z');
	await addUpcomingEvent(db, 'First past event', '2020-03-02T17:00:00Z');
	await addUpcomingEvent(db, 'Second past event', '2020-03-01T17:00:00Z');
	await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	await skipFonts(page);
	await page.addInitScript(() => {
		document.addEventListener('animationstart', (event) => {
			if (
				event.animationName === 'event-timeline-enter' &&
				event.target.matches('.event-details')
			) {
				event.target.dataset.entranceStarted = 'true';
			}
			if (event.animationName === 'event-timeline-draw' && event.pseudoElement === '::before') {
				event.target.dataset.lineStarted = 'true';
			}
		});
	});
	await page.goto(new URL('/events', dashboard).href);

	const views = page.getByRole('navigation', { name: 'Event views' });
	const rows = page.locator('.event-timeline > li');
	for (const view of ['Past', 'Upcoming', 'Past']) {
		await views.getByRole('link', { name: view }).click();
		const firstEvent = page.getByRole('link', { name: `First ${view.toLowerCase()} event` });
		await expect(firstEvent).toHaveAttribute('data-entrance-started', 'true');
		await expect(rows.first()).toHaveAttribute('data-line-started', 'true');
		await expect(rows.nth(1).locator('.event-details')).toHaveCSS('animation-delay', '0.15s');
		const timing = await rows.evaluateAll(([first, second]) => {
			const line = getComputedStyle(first, '::before');
			return {
				lineArrival: parseFloat(line.animationDelay) + parseFloat(line.animationDuration),
				dotEntrance: parseFloat(getComputedStyle(second, '::after').animationDelay),
			};
		});
		expect(timing).toEqual({ lineArrival: 0.15, dotEntrance: 0.15 });
	}

	await page.emulateMedia({ reducedMotion: 'reduce' });
	await views.getByRole('link', { name: 'Upcoming' }).click();
	await expect(page.getByRole('link', { name: 'First upcoming event' })).toHaveCSS(
		'animation-name',
		'none',
	);
	expect(
		await rows.first().evaluate((row) => getComputedStyle(row, '::before').animationName),
	).toBe('none');
});

test('shares dashboard navigation and breadcrumbs across desktop and mobile', async ({
	page,
	worker,
}) => {
	const { dashboard: dash, token } = worker;
	const venues = new URL('/venues', dash);
	await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	await skipFonts(page);
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(new URL('/events', dash).href);
	const nav = page.getByRole('navigation', { name: 'Dashboard navigation' });
	const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
	const heading = page.getByRole('heading', { level: 1 });
	await expect(heading).toHaveText('Events');
	await expect(page.locator('.desktop-account-label')).toHaveText('or...r@e...e.test');
	const desktopNavItems = page.locator(
		'.dashboard-header .brand-logo, .desktop-nav a, .desktop-account-label',
	);
	await expect(desktopNavItems).toHaveCount(6);
	for (const width of [1024, 1440]) {
		await page.setViewportSize({ width, height: 900 });
		const gaps = await desktopNavItems.evaluateAll((items) => {
			const boxes = items.map((item) => item.getBoundingClientRect());
			return boxes.slice(1).map((box, index) => box.left - boxes[index].right);
		});
		expect(gaps[0]).toBeGreaterThan(0);
		expect(gaps[0]).toBeCloseTo(gaps.at(-1), 1);
		for (const gap of gaps.slice(1, -1)) expect(gap).toBeCloseTo(24, 1);
	}
	const eventsHeading = await heading.boundingBox();
	await expect(nav.getByRole('link', { name: 'Events', exact: true })).toHaveAttribute(
		'aria-current',
		'page',
	);
	await expect(page.getByTitle('or...r@e...e.test', { exact: true })).toBeVisible();
	await nav.getByRole('link', { name: 'Speakers' }).click();
	await expect(heading).toHaveText('Speakers');
	const speakersHeading = await heading.boundingBox();
	expect(speakersHeading.x).toBeCloseTo(eventsHeading.x, 0);
	expect(speakersHeading.y).toBeCloseTo(eventsHeading.y, 0);
	expect(speakersHeading.height).toBeCloseTo(eventsHeading.height, 0);
	await nav.getByRole('link', { name: 'Venues', exact: true }).click();
	await expect(page).toHaveURL(venues.href);
	await expect(nav.getByRole('link', { name: 'Venues' })).toHaveAttribute('aria-current', 'page');
	await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Venues');
	await expect(page.getByText('LivingDocs', { exact: true })).toBeVisible();
	const venuesHeading = await heading.boundingBox();
	expect(venuesHeading.x).toBeCloseTo(eventsHeading.x, 0);
	expect(venuesHeading.y).toBeCloseTo(eventsHeading.y, 0);
	expect(venuesHeading.height).toBeCloseTo(eventsHeading.height, 0);
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Venues' })).toBeVisible();

	await page.setViewportSize({ width: 320, height: 844 });
	const menu = page.getByLabel('Navigation menu', { exact: true });
	await expect(nav).toHaveCount(0);
	await menu.click();
	await expect(menu).toHaveAttribute('aria-expanded', 'true');
	await expect(nav.getByRole('link', { name: 'Venues' })).toBeVisible();
	await expect(nav.getByText('or...r@e...e.test', { exact: true })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(menu).toBeFocused();
	await expect(menu).toHaveAttribute('aria-expanded', 'false');

	await menu.click();
	await nav.getByRole('link', { name: 'Events', exact: true }).click();
	await expect(page).toHaveURL(new URL('/events', dash).href);
	await expect(menu).toHaveAttribute('aria-expanded', 'false');
	await page.getByRole('link', { name: 'Create event' }).click();
	await expect(breadcrumb.getByRole('link', { name: 'Events' })).toHaveAttribute('href', '/events');
	await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Create');
	await expect(breadcrumb.locator('.ui-breadcrumb-separator[aria-hidden="true"] svg')).toHaveCount(
		2,
	);

	const navbar = page.locator('[data-site-navbar]');
	await page.setViewportSize({ width: 320, height: 480 });
	await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
	await expect(navbar).toHaveAttribute('data-at-top', '');
	await page.evaluate(() => window.scrollTo({ top: 160, behavior: 'instant' }));
	await expect(navbar).not.toHaveAttribute('data-at-top');
	await expect(navbar.locator('header')).toHaveCSS('transition-timing-function', 'ease-out');
});
