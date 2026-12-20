import { expect } from '@playwright/test';
import { test } from '../fixtures/dashboard.mjs';
import { stubTurnstile } from '../fixtures/worker.mjs';
import { addPollTalks, addUpcomingEvent, openPoll, skipFonts } from '../fixtures/helpers.mjs';

test('scopes dashboard talk updates and removal to the event in the URL', async ({
	request,
	worker,
}) => {
	const { db, dashboard, token } = worker;
	const { id: pollId } = await openPoll(db);
	const [talkId] = await addPollTalks(db, pollId, 'Talk in another event');
	const otherEventId = await addUpcomingEvent(db, 'Other event', '2099-01-01T18:00:00Z');
	const endpoint = new URL(`/api/events/${otherEventId}/talks/${talkId}`, dashboard).href;
	const headers = { 'Cf-Access-Jwt-Assertion': token, Origin: dashboard.origin };

	const update = await request.patch(endpoint, { headers, form: { presented: '1' } });
	expect(update.status()).toBe(404);
	expect(await update.json()).toEqual({ error: 'Talk not found.' });

	const removal = await request.delete(endpoint, { headers, form: { confirm: talkId } });
	expect(removal.status()).toBe(404);
	expect(await removal.json()).toEqual({ error: 'Talk not found.' });
	expect(
		await db.prepare('SELECT presented FROM talks WHERE id = ?').bind(talkId).first('presented'),
	).toBe(0);
});

test('catches up on organizer talks after the socket drops and resumes live updates', async ({
	page,
	organizer,
	worker,
}) => {
	const { dashboard, db, url } = worker;
	const { id: pollId } = await openPoll(db);
	await addPollTalks(db, pollId, 'Existing talk');
	const eventId = await db
		.prepare('SELECT event_id FROM polls WHERE id = ?')
		.bind(pollId)
		.first('event_id');
	const eventPath = `/events/${eventId}`;
	const isTalksEndpoint = (address) => address.pathname === `/api${eventPath}/talks`;
	const submissionUrl = new URL(`/submit-talk/${pollId}`, url);
	const talks = organizer.getByRole('region', { name: 'Talks assigned to this event' });
	let connection;
	let offline = false;

	await organizer.routeWebSocket(isTalksEndpoint, async (client) => {
		if (offline) {
			await client.close({ code: 1011 });
			return;
		}
		const server = client.connectToServer();
		const active = { client, server, refreshFrames: 0 };
		connection = active;
		server.onMessage((message) => {
			if (offline || connection !== active) return;
			if (message === 'refresh') active.refreshFrames++;
			client.send(message);
		});
	});

	async function submitTalk(title) {
		await page.goto(submissionUrl.href);
		await page.getByRole('textbox', { name: 'Talk title' }).fill(title);
		await page.getByRole('textbox', { name: 'Speaker name' }).fill('Attendee Speaker');
		await page.getByRole('button', { name: 'Submit talk', exact: true }).click();
		await expect(page.getByRole('heading', { name: 'Talk Submitted' })).toBeVisible();
	}

	await skipFonts(page);
	await stubTurnstile(page);
	await organizer.goto(new URL(eventPath, dashboard).href);
	await expect(talks.getByRole('heading', { name: 'Existing talk' })).toBeVisible();
	await expect.poll(() => connection?.refreshFrames).toBe(1);

	const disconnected = connection;
	offline = true;
	await Promise.all([
		disconnected.client.close({ code: 1011 }),
		disconnected.server.close({ code: 1011 }),
	]);
	const offlineTalk = 'Talk while disconnected';
	await Promise.all([
		organizer.waitForResponse(
			async (response) =>
				isTalksEndpoint(new URL(response.url())) &&
				response.ok() &&
				(await response.json()).some((talk) => talk.title === offlineTalk),
		),
		submitTalk(offlineTalk),
	]);
	await expect(talks.getByRole('heading', { name: offlineTalk })).toBeVisible();

	offline = false;
	await expect.poll(() => (connection === disconnected ? 0 : connection.refreshFrames)).toBe(1);
	await submitTalk('Talk after reconnect');
	await expect.poll(() => connection.refreshFrames).toBeGreaterThan(1);
	await expect(talks.getByRole('heading', { name: 'Talk after reconnect' })).toBeVisible();
});

test('serves the authenticated Solid event directory and deep links on the dashboard host', async ({
	page,
	worker,
}) => {
	const { dashboard: dash, url, db, token } = worker;
	const eventId = await addUpcomingEvent(db, 'Solid event', '2099-03-01T17:00:00Z');
	await addUpcomingEvent(db, 'Past Solid event', '2020-03-01T17:00:00Z');
	const events = new URL('/events', dash);
	const api = new URL('/api/events', dash);
	const denied = await page.request.get(events.href);
	expect(denied.status()).toBe(403);
	expect((await page.request.get(api.href)).status()).toBe(403);

	await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	await skipFonts(page);
	await page.setViewportSize({ width: 1440, height: 900 });
	const response = await page.goto(events.href);
	expect(response.status()).toBe(200);
	expect(response.headers()['cache-control']).toBe('private, no-store');
	await expect(page.getByRole('link', { name: 'Solid event', exact: true })).toBeVisible();
	const eventViews = page.getByRole('navigation', { name: 'Event views' });
	const selectedView = eventViews.locator('[aria-current="page"]');
	const past = eventViews.getByRole('link', { name: 'Past', exact: true });
	const upcoming = eventViews.getByRole('link', { name: 'Upcoming', exact: true });
	await expect(selectedView).toHaveText(['Upcoming']);
	await past.hover();
	await expect(past).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
	await past.click();
	await expect(page.getByRole('link', { name: 'Past Solid event' })).toBeVisible();
	await expect(selectedView).toHaveText(['Past']);
	await upcoming.click();
	await expect(selectedView).toHaveText(['Upcoming']);
	await page.getByRole('link', { name: 'Solid event', exact: true }).click();
	await expect(page).toHaveURL(new URL(`/events/${eventId}`, dash).href);
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Solid event' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Edit event' })).toHaveAttribute(
		'href',
		`/events/${eventId}/edit`,
	);

	const dashboardBundle = await page.locator('script[type="module"][src]').getAttribute('src');
	expect((await page.request.get(new URL(dashboardBundle, url).href)).status()).toBe(404);
	expect((await page.request.get(new URL('/api/events', url).href)).status()).toBe(404);
	expect((await page.request.get(url.href)).status()).toBe(200);

	const { id: pollId } = await openPoll(db);
	const [talkId] = await addPollTalks(
		db,
		pollId,
		'Live preview talk',
		...Array.from({ length: 5 }, (_, index) => `Other talk ${index + 1}`),
	);
	const liveEventId = await db
		.prepare('SELECT event_id FROM polls WHERE id = ?')
		.bind(pollId)
		.first('event_id');
	const liveEventPath = `/events/${liveEventId}`;
	const [socket] = await Promise.all([
		page.waitForEvent(
			'websocket',
			(connection) => new URL(connection.url()).pathname === `/api${liveEventPath}/talks`,
		),
		page.goto(new URL(liveEventPath, dash).href),
	]);
	const talks = page.getByRole('region', { name: 'Talks assigned to this event' });
	await expect(talks).toHaveAttribute('tabindex', '0');
	await expect(talks).toHaveCSS('scrollbar-gutter', 'stable');
	await expect(talks.getByRole('listitem')).toHaveCount(6);
	await expect(page.getByRole('link', { name: 'Voting results' })).toHaveAttribute(
		'href',
		`https://barcamp.zuerich/vote/${pollId}/results`,
	);
	const lastTalk = talks.getByText('Other talk 5');
	await expect(lastTalk).not.toBeInViewport();
	await talks.focus();
	await page.keyboard.press('PageDown');
	await expect(lastTalk).toBeInViewport();
	await page.keyboard.press('Home');

	const liveTalk = page.getByRole('listitem').filter({ hasText: 'Live preview talk' });
	await expect(liveTalk).toBeVisible();
	const presented = liveTalk.getByRole('switch', { name: 'Presented' });
	await expect(presented).not.toBeChecked();
	const [, changed] = await Promise.all([
		socket.waitForEvent('framereceived', { predicate: ({ payload }) => payload === 'refresh' }),
		page.request.patch(new URL(`/api${liveEventPath}/talks/${talkId}`, dash).href, {
			headers: { Origin: dash.origin, 'Cf-Access-Jwt-Assertion': token },
			form: { presented: '1' },
		}),
	]);
	expect(changed.status()).toBe(204);
	await expect(presented).toBeChecked();

	await liveTalk.hover();
	await presented.click();
	await expect(presented).not.toBeChecked();
	expect(
		await db.prepare('SELECT presented FROM talks WHERE id = ?').bind(talkId).first('presented'),
	).toBe(0);

	for (const voter of ['a', 'b']) {
		await db
			.prepare('INSERT INTO votes (poll_id, voter_hash, talk_id) VALUES (?, ?, ?)')
			.bind(pollId, voter.repeat(64), talkId)
			.run();
	}
	await liveTalk.hover();
	await liveTalk.getByRole('link', { name: 'Remove talk' }).click();
	const removalUrl = new URL(`${liveEventPath}/talks/${talkId}/remove`, dash).href;
	await expect(page).toHaveURL(removalUrl);
	expect((await page.reload()).status()).toBe(200);
	await expect(page.getByRole('heading', { name: 'Remove talk' })).toBeVisible();
	await expect(page.getByText('This also deletes any votes for this talk.')).toBeVisible();
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page.getByRole('heading', { name: 'Talks', exact: true })).toBeFocused();
	await expect(liveTalk).toBeVisible();
	await page.goto(removalUrl);
	await page.getByRole('button', { name: 'Remove talk' }).click();
	await expect(page).toHaveURL(new URL(`${liveEventPath}#talks-heading`, dash).href);
	await expect(page.getByRole('heading', { name: 'Talks', exact: true })).toBeFocused();
	await expect(liveTalk).toHaveCount(0);
	await expect(talks).not.toHaveAttribute('tabindex', '0');
	expect(
		await db
			.prepare('SELECT COUNT(*) AS count FROM votes WHERE talk_id = ?')
			.bind(talkId)
			.first('count'),
	).toBe(0);
	await page.goto(removalUrl);
	await expect(page.getByRole('heading', { name: 'Talk not found' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Back to event' })).toHaveAttribute(
		'href',
		`${liveEventPath}#talks-heading`,
	);

	await page.route(
		new URL(`/api/events/${eventId}`, dash).href,
		(route) => route.fulfill({ status: 503, json: { error: 'Dashboard unavailable. Try again.' } }),
		{ times: 1 },
	);
	await page.goto(new URL(`/events/${eventId}/edit`, dash).href);
	await expect(page.getByRole('heading', { name: 'Event unavailable' })).toBeVisible();
	await expect(page.getByRole('alert')).toHaveText('Dashboard unavailable. Try again.');
	await page.getByRole('link', { name: 'Back to events' }).click();
	await expect(page.getByRole('heading', { name: 'Events', exact: true })).toBeVisible();
});
