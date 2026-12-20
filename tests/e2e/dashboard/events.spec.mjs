import { expect } from '@playwright/test';
import { test, chooseOption, chooseStart } from '../fixtures/dashboard.mjs';
import { addPollTalks, addUpcomingEvent, skipFonts } from '../fixtures/helpers.mjs';

test('rejects invalid dashboard settings writes without changing the event', async ({
	request,
	worker,
}) => {
	const { db, dashboard, token } = worker;
	const eventId = await addUpcomingEvent(db, 'Settings validation', '2099-01-01T18:00:00Z');
	const endpoint = new URL(`/api/events/${eventId}/settings`, dashboard).href;
	const auth = { 'Cf-Access-Jwt-Assertion': token };
	const headers = {
		...auth,
		Origin: dashboard.origin,
		'Content-Type': 'application/x-www-form-urlencoded',
	};
	const enabled = 'talk_submissions_open=1';
	const readSetting = () =>
		db
			.prepare('SELECT talk_submissions_open FROM events WHERE id = ?')
			.bind(eventId)
			.first('talk_submissions_open');

	const missingOrigin = await request.patch(endpoint, {
		headers: auth,
		form: { talk_submissions_open: '1' },
	});
	expect(missingOrigin.status()).toBe(403);
	expect(await missingOrigin.json()).toEqual({ error: 'Submit this request from the dashboard.' });

	for (const [label, data] of [
		['duplicate switch', `${enabled}&talk_submissions_open=0`],
		['unknown switch', 'public=1'],
		['invalid value', 'talk_submissions_open=true'],
		['oversized body', `${enabled}${'&'.repeat(256)}`],
	]) {
		const rejected = await request.patch(endpoint, { headers, data });
		expect(rejected.status(), label).toBe(400);
		expect(await rejected.json(), label).toEqual({
			error: 'The switch could not be saved. Try again.',
		});
	}
	expect(await readSetting()).toBe(0);

	const accepted = await request.patch(endpoint, { headers, data: enabled });
	expect(accepted.status()).toBe(204);
	expect(await readSetting()).toBe(1);
});

test('can retry opening voting after a dashboard settings save fails', async ({
	organizer,
	worker,
}) => {
	const { db, dashboard } = worker;
	const title = 'Voting switch retry';
	const eventId = await addUpcomingEvent(db, title, '2099-01-01T18:00:00Z');
	const pollId = await db
		.prepare('INSERT INTO polls (event_id, voting_open) VALUES (?, 0) RETURNING id')
		.bind(eventId)
		.first('id');
	const eventUrl = new URL(`/events/${eventId}`, dashboard).href;
	await organizer.goto(eventUrl);
	await expect(organizer.getByRole('heading', { name: title })).toBeVisible();
	const participation = organizer.getByRole('region', { name: 'Participation controls' });
	const voting = participation.getByRole('switch', { name: 'Voting', exact: true });
	const form = participation.getByRole('link', { name: 'Voting (opens in a new tab)' });
	const qr = participation.getByRole('link', { name: 'Open voting QR code' });
	const alert = participation.getByRole('alert');
	await expect(voting).not.toBeChecked();
	await organizer.route(
		`**/api/events/${eventId}/settings`,
		(route) => route.fulfill({ status: 503 }),
		{ times: 1 },
	);

	await voting.click();
	await expect(alert).toHaveText('The switch could not be saved. Try again.');
	await expect(voting).toBeEnabled();
	await expect(voting).not.toBeChecked();
	await expect(form).toHaveCount(0);
	await expect(qr).toHaveAttribute('aria-disabled', 'true');

	await voting.click();
	await expect(voting).toBeChecked();
	await expect(alert).toHaveCount(0);
	await expect(form).toHaveAttribute('href', `https://barcamp.zuerich/vote/${pollId}`);
	await expect(qr).toHaveAttribute('href', `https://barcamp.zuerich/vote/${pollId}/qr`);
	await organizer.reload();
	await expect(voting).toBeChecked();
	await expect(form).toHaveAttribute('href', `https://barcamp.zuerich/vote/${pollId}`);
});

test('retries event creation after a lost response without duplicating the event or poll', async ({
	organizer,
	worker,
}) => {
	const { dashboard, db } = worker;
	const title = 'An event with a lost response';
	const endpoint = new URL('/api/events', dashboard).href;
	await organizer.goto(new URL('/events/new', dashboard).href);
	await organizer.getByLabel('Event title').fill(title);
	await chooseOption(organizer, 'Venue', 'LivingDocs · Tellstrasse 31, 8004 Zürich');
	await chooseStart(organizer, new Date().toISOString().slice(0, 10), '18:00');
	const create = organizer.getByRole('button', { name: 'Create event' });
	let initialStatus;
	await organizer.route(
		endpoint,
		async (route) => {
			initialStatus = (await route.fetch()).status();
			await route.abort('connectionreset');
		},
		{ times: 1 },
	);
	await create.click();
	await expect(organizer.getByRole('alert')).toHaveText('The event could not be saved. Try again.');
	expect(initialStatus).toBe(201);
	const savedEvents = db.prepare(`
		SELECT events.id, events.title, polls.id AS poll_id
		FROM events LEFT JOIN polls ON polls.event_id = events.id
	`);
	const { results: original } = await savedEvents.all();
	expect(original).toEqual([{ id: expect.any(String), title, poll_id: expect.any(String) }]);

	const [retry] = await Promise.all([organizer.waitForResponse(endpoint), create.click()]);
	expect(retry.status()).toBe(201);
	await expect(organizer).toHaveURL(new URL(`/events/${original[0].id}`, dashboard).href);
	await expect(organizer.getByRole('heading', { name: title, exact: true })).toBeVisible();
	expect((await savedEvents.all()).results).toEqual(original);
});

test('creates, edits, controls and removes an event from Solid', async ({ page, worker }) => {
	const { dashboard: dash, url, db, token } = worker;
	await page.context().setExtraHTTPHeaders({ 'Cf-Access-Jwt-Assertion': token });
	await skipFonts(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(new URL('/events', dash).href);
	const venuesReady = Promise.withResolvers();
	await page.route(
		'**/api/venues',
		async (route) => {
			await venuesReady.promise;
			await route.continue();
		},
		{ times: 1 },
	);
	await page.getByRole('link', { name: 'Create event' }).click();
	await expect(page.getByRole('heading', { name: 'Create event' })).toBeVisible();
	const venue = page.getByRole('button', { name: /^Venue\b/ });
	const startDate = new Date();
	startDate.setUTCDate(15);
	startDate.setUTCMonth(startDate.getUTCMonth() + 1);
	const date = startDate.toISOString().slice(0, 10);
	try {
		await expect(venue).toBeDisabled();
		for (const dots of ['', '.', '..', '...', '']) {
			await expect(venue).toHaveText(`Loading venues${dots}`);
		}
	} finally {
		venuesReady.resolve();
	}
	await expect(venue).toBeEnabled();
	await expect(venue).toHaveText('Select a venue');
	await page.getByLabel('Event title').fill('   ');
	await chooseOption(page, 'Venue', 'LivingDocs · Tellstrasse 31, 8004 Zürich');
	await chooseStart(page, date, '16:00');
	await page.getByRole('button', { name: 'Create event' }).click();
	await expect(page.getByRole('alert')).toHaveText('Enter an event title within the field limit.');

	const created = 'Solid management event';
	await page.getByLabel('Event title').fill(created);
	await page.getByRole('button', { name: 'Create event' }).click();
	await expect(page.getByRole('heading', { name: created })).toBeVisible();
	const {
		id,
		public: visibility,
		pollId,
	} = await db
		.prepare(
			'SELECT events.id, events.public, polls.id AS pollId FROM events JOIN polls ON polls.event_id = events.id WHERE events.title = ?',
		)
		.bind(created)
		.first();
	expect(visibility).toBe(0);

	const voting = page.getByRole('switch', { name: 'Voting', exact: true });
	const participation = page.getByRole('region', { name: 'Participation controls' });
	const votingForm = participation.getByRole('link', { name: 'Voting (opens in a new tab)' });
	const submissionsForm = participation.getByRole('link', {
		name: 'Talk submissions (opens in a new tab)',
	});
	await expect(votingForm).toHaveCount(0);
	await expect(submissionsForm).toHaveCount(0);
	await participation.locator('.participation-label').filter({ hasText: 'Voting' }).click();
	await expect(voting).not.toBeChecked();
	const votingQr = participation.getByRole('link', { name: 'Open voting QR code' });
	await expect(votingQr).toHaveAttribute('aria-disabled', 'true');
	await expect(votingQr).not.toHaveAttribute('href');
	const wrongOrigin = await page.request.patch(new URL(`/api/events/${id}/settings`, dash).href, {
		headers: { Origin: url.origin },
		form: { voting_open: '1' },
	});
	expect(wrongOrigin.status()).toBe(403);
	await expect(voting).not.toBeChecked();

	const editEvent = page.getByRole('link', { name: 'Edit event' });
	const removeEvent = page.getByRole('link', { name: 'Remove event' });
	for (const action of [editEvent, removeEvent]) {
		await expect(action.locator('svg')).toBeVisible();
		await expect(action).toHaveText('');
	}

	await editEvent.click();
	await expect(page.getByRole('heading', { name: 'Edit event' })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Venue\b/ })).toContainText('LivingDocs');
	await expect(page.locator('input[name="start_date"]')).toHaveValue(date);
	await expect(page.getByLabel('Start time', { exact: true })).toHaveValue('16:00');
	await page.getByLabel('Event title').fill('Edited Solid event');
	await chooseOption(page, 'Visibility', 'Public');
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(page.getByRole('heading', { name: 'Edited Solid event' })).toBeVisible();
	const submissions = page.getByRole('switch', { name: 'Talk submissions' });
	const settingsReady = Promise.withResolvers();
	await page.route(
		`**/api/events/${id}/settings`,
		async (route) => {
			await settingsReady.promise;
			await route.continue();
		},
		{ times: 1 },
	);
	try {
		await voting.click();
		for (const control of [voting, submissions]) {
			await expect(control).toBeDisabled();
			const track = participation
				.locator('.ui-switch')
				.filter({ has: control })
				.locator('.switch-track');
			await expect(track).toHaveCSS('opacity', '1');
		}
		await expect(voting).not.toBeChecked();
		await expect(votingForm).toHaveCount(0);
	} finally {
		settingsReady.resolve();
	}
	await expect(voting).toBeChecked();
	await expect(votingForm).toHaveAttribute('href', `https://barcamp.zuerich/vote/${pollId}`);
	await expect(votingForm).toHaveAttribute('target', '_blank');
	await expect(page.getByRole('link', { name: 'Open voting QR code' })).toHaveAttribute(
		'href',
		`https://barcamp.zuerich/vote/${pollId}/qr`,
	);
	await submissions.click();
	await expect(submissions).toBeChecked();
	await expect(submissionsForm).toHaveAttribute(
		'href',
		`https://barcamp.zuerich/submit-talk/${pollId}`,
	);
	await expect(submissionsForm).toHaveAttribute('target', '_blank');
	await page.reload();
	await expect(voting).toBeChecked();
	await expect(submissions).toBeChecked();
	await participation.screenshot({ path: test.info().outputPath('participation-mobile.png') });
	await voting.click();
	await expect(votingForm).toHaveCount(0);
	await expect(
		participation
			.locator('.participation-label')
			.filter({ hasText: 'Voting' })
			.locator('.participation-form-icon'),
	).toBeVisible();
	await expect(submissionsForm).toBeVisible();

	const [talkId] = await addPollTalks(db, pollId, 'Talk removed with the event');
	await db
		.prepare('INSERT INTO votes (poll_id, voter_hash, talk_id) VALUES (?, ?, ?)')
		.bind(pollId, 'a'.repeat(64), talkId)
		.run();

	await removeEvent.click();
	await expect(
		page.locator('strong').getByText('Edited Solid event', { exact: true }),
	).toBeVisible();
	await page.getByRole('button', { name: 'Remove event' }).click();
	await expect(page).toHaveURL(new URL('/events', dash).href);
	await expect(page.getByRole('link', { name: 'Edited Solid event' })).toHaveCount(0);
	expect(await db.prepare('SELECT id FROM events WHERE id = ?').bind(id).first()).toBeNull();
	expect(await db.prepare('SELECT id FROM polls WHERE id = ?').bind(pollId).first()).toBeNull();
	await expect
		.poll(async () => (await worker.qrCodes.list({ prefix: `polls/${pollId}/` })).objects.length)
		.toBe(0);
	expect(await db.prepare('SELECT id FROM talks WHERE id = ?').bind(talkId).first()).toBeNull();
	expect(
		await db.prepare('SELECT poll_id FROM votes WHERE poll_id = ?').bind(pollId).first(),
	).toBeNull();
});
