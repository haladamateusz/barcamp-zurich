import { expect } from '@playwright/test';
import { test, stubTurnstile } from '../fixtures/worker.mjs';
import { expectCenteredOutcome, openPoll, skipFonts, submitTalk } from '../fixtures/helpers.mjs';

test('accepts talks only for an existing open event on the Zürich calendar day', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	const form = page.locator('#talk-form');
	const now = Math.floor(Date.now() / 1000);
	const closedHeading = page.getByRole('heading', {
		name: 'Talk submissions are closed',
		exact: true,
	});
	await skipFonts(page);
	await stubTurnstile(page);
	await page.goto(new URL(`/submit-talk/${crypto.randomUUID()}`, url).href);
	await expectCenteredOutcome(page, closedHeading);
	expect(await db.prepare('SELECT COUNT(*) AS count FROM events').first()).toEqual({ count: 0 });

	const venue = await db
		.prepare("INSERT INTO venues (title, street) VALUES ('Venue', 'Address') RETURNING id")
		.first();
	const { results: events } = await db
		.prepare(
			`
			INSERT INTO events (title, starts_at, venue_id, public, talk_submissions_open)
			VALUES ('Past', ?1, ?4, 1, 1),
			       ('Future', ?2, ?4, 1, 1),
			       ('Unpublished', ?3, ?4, 0, 1),
			       ('Today', ?3, ?4, 1, 0)
			RETURNING id, title
		`,
		)
		.bind(now - 172_800, now + 172_800, now, venue.id)
		.all();
	const today = events.find(({ title }) => title === 'Today').id;
	const { results: polls } = await db
		.prepare('INSERT INTO polls (event_id) SELECT id FROM events RETURNING id, event_id')
		.all();
	const todayPoll = polls.find(({ event_id }) => event_id === today);
	const submission = new URL(`/submit-talk/${todayPoll.id}`, url).href;
	const setOpen = (open) =>
		db.prepare('UPDATE events SET talk_submissions_open = ? WHERE id = ?').bind(open, today).run();

	await page.goto(submission);
	await expect(closedHeading).toBeVisible();
	await expect(form).toHaveCount(0);

	await setOpen(1);
	await page.reload({ waitUntil: 'domcontentloaded' });
	await expect(form.locator('[name="event_id"]')).toHaveValue(today);
	const staleForm = await form.evaluate((element) => Object.fromEntries(new FormData(element)));
	const endpoint = new URL('/api/submissions', url);
	const submit = ({ id, event_id }) =>
		page.request.post(endpoint.href, {
			headers: { Origin: endpoint.origin },
			form: {
				...staleForm,
				event_id,
				poll_id: id,
				title: 'A talk for today',
				speaker: 'Test Speaker',
				'cf-turnstile-response': 'test-' + staleForm.submission_key,
			},
		});

	for (const poll of polls.filter(({ event_id }) => event_id !== today)) {
		expect((await submit(poll)).status()).toBe(409);
	}
	await setOpen(0);
	expect((await submitTalk(page, 'A talk for today')).status()).toBe(409);
	await expect(closedHeading).toBeFocused();
	await expect(form).toBeHidden();
	await expectCenteredOutcome(page, closedHeading);
	expect(await db.prepare('SELECT COUNT(*) AS count FROM talks').first()).toEqual({ count: 0 });
	await setOpen(1);
	expect((await submit(todayPoll)).status()).toBe(201);
	expect(await db.prepare('SELECT event_id FROM talks').all()).toMatchObject({
		results: [{ event_id: today }],
	});
	expect(await db.prepare('SELECT COUNT(*) AS count FROM events').first()).toEqual({ count: 4 });
});

test('submits to the event in the poll link when two events are open', async ({ page, worker }) => {
	const { url, db } = worker;
	const startsAt = new Date();
	const firstPoll = await openPoll(db, startsAt);
	const targetPoll = await openPoll(db, startsAt);
	await db.prepare('UPDATE polls SET voting_open = 0 WHERE id = ?').bind(targetPoll.id).run();
	const eventId = (poll) =>
		db.prepare('SELECT event_id FROM polls WHERE id = ?').bind(poll.id).first('event_id');
	const targetEvent = await eventId(targetPoll);
	const path = `/submit-talk/${targetPoll.id}`;

	await skipFonts(page);
	await stubTurnstile(page);
	expect((await page.goto(new URL('/submit-talk', url).href))?.status()).toBe(404);
	await expect(page.locator('#talk-form')).toHaveCount(0);
	await page.goto(new URL(path, url).href);
	const form = page.locator('#talk-form');
	await expect(form.locator('[name="event_id"]')).toHaveValue(targetEvent);
	const submission = await form.evaluate((element) => Object.fromEntries(new FormData(element)));
	const submit = (form) =>
		page.request.post(new URL('/api/submissions', url).href, {
			headers: { Origin: url.origin },
			form: {
				...form,
				title: 'An invalid talk submission',
				speaker: 'Test Speaker',
				'cf-turnstile-response': `test-${submission.submission_key}`,
			},
		});
	const withoutPoll = { ...submission };
	delete withoutPoll.poll_id;
	expect((await submit(withoutPoll)).status()).toBe(400);
	expect((await submit({ ...submission, event_id: await eventId(firstPoll) })).status()).toBe(409);

	expect((await submitTalk(page, 'A talk for the second event')).status()).toBe(201);
	await expect(page.getByRole('link', { name: 'Submit another talk' })).toHaveAttribute(
		'href',
		path,
	);
	expect((await db.prepare('SELECT event_id FROM talks').all()).results).toEqual([
		{ event_id: targetEvent },
	]);

	await db
		.prepare('UPDATE events SET talk_submissions_open = 0 WHERE id = ?')
		.bind(targetEvent)
		.run();
	expect((await page.reload())?.status()).toBe(404);
	await expect(page.getByRole('heading', { name: 'Talk submissions are closed' })).toBeVisible();
	await expect(form).toHaveCount(0);
});

test('reuses the speaker ID for concurrent talk submissions and preserves retries', async ({
	request,
	worker,
}) => {
	const { url, db } = worker;
	const { id: pollId } = await openPoll(db);
	const { event_id } = await db
		.prepare('SELECT event_id FROM polls WHERE id = ?')
		.bind(pollId)
		.first();
	const endpoint = new URL('/api/submissions', url);
	const firstKey = crypto.randomUUID();
	const secondKey = crypto.randomUUID();
	const submit = (key, title, speaker, company, social) =>
		request.post(endpoint.href, {
			headers: { Origin: endpoint.origin },
			form: {
				event_id,
				poll_id: pollId,
				submission_key: key,
				title,
				speaker,
				company,
				social,
				'cf-turnstile-response': `test-${key}`,
			},
		});
	const firstTalk = [
		firstKey,
		'First talk',
		'Test Speaker',
		'First company',
		'https://example.com/first',
	];
	const secondTalk = [
		secondKey,
		'Another talk',
		' Test Speaker ',
		'Second company',
		'https://example.com/second',
	];
	const responses = await Promise.all([submit(...firstTalk), submit(...secondTalk)]);
	expect(responses.map((response) => response.status())).toEqual([201, 201]);
	expect((await submit(...secondTalk)).status()).toBe(204);
	expect((await submit(secondKey, 'Another talk', 'Other Speaker', '', '')).status()).toBe(409);

	const { results: speakers } = await db.prepare('SELECT * FROM speakers').all();
	expect(speakers).toEqual([
		{
			id: expect.any(String),
			name: 'Test Speaker',
			company: expect.stringMatching(/^(First|Second) company$/),
			social: expect.stringMatching(/^https:\/\/example\.com\/(first|second)$/),
			photo_url: null,
			photo_version: null,
		},
	]);
	const { results: talks } = await db.prepare('SELECT speaker_id FROM talks').all();
	expect(talks).toEqual([{ speaker_id: speakers[0].id }, { speaker_id: speakers[0].id }]);
});

test('keeps the talk draft while the speaker corrects an invalid social link', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	const { id: pollId } = await openPoll(db);
	await skipFonts(page);
	await stubTurnstile(page);
	await page.goto(new URL(`/submit-talk/${pollId}`, url).href);
	const title = 'Sharing a project';
	const company = page.getByRole('textbox', { name: /Company name/ });
	const website = page.getByRole('textbox', { name: /Social or website link/ });
	const photoPermission = page.getByRole('checkbox', { name: /post a photo of me/ });
	const message = 'Enter an HTTPS link of up to 500 characters.';
	await company.fill('Example Company');
	await photoPermission.uncheck();
	await website.fill('http://example.com');
	expect((await submitTalk(page, title)).status()).toBe(400);
	await expect(page.getByRole('alert')).toHaveText('Check the highlighted fields and try again.');
	await expect(page.getByText(message)).toBeVisible();
	await expect(website).toHaveAccessibleDescription(message);
	await expect(website).toHaveAttribute('aria-invalid', 'true');
	await expect(website).toBeFocused();
	expect(await db.prepare('SELECT id FROM talks').first()).toBeNull();

	await website.fill('https://example.com/me');
	await expect(page.getByText(message)).toBeHidden();
	await expect(website).not.toHaveAttribute('aria-invalid');
	await expect(website).toHaveAccessibleDescription('');
	await expect(page.getByRole('textbox', { name: 'Talk title' })).toHaveValue(title);
	await expect(page.getByRole('textbox', { name: 'Speaker name' })).toHaveValue('Test Speaker');
	await expect(company).toHaveValue('Example Company');
	await expect(photoPermission).not.toBeChecked();
	await page.getByRole('button', { name: 'Submit talk', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Talk Submitted' })).toBeVisible();
	const { results } = await db
		.prepare('SELECT title, social_url, allow_photo_publication FROM talks')
		.all();
	expect(results).toEqual([
		{ title, social_url: 'https://example.com/me', allow_photo_publication: 0 },
	]);
});

test('saves both publication choices independently in D1', async ({ page, worker }) => {
	const { url, db } = worker;
	const { id: pollId } = await openPoll(db);
	await skipFonts(page);
	await stubTurnstile(page);
	const submission = new URL(`/submit-talk/${pollId}`, url).href;
	const titlePermission = page.getByRole('checkbox', { name: /feature my talk title and name/ });
	const photoPermission = page.getByRole('checkbox', { name: /post a photo of me/ });

	for (const [allowTitle, allowPhoto] of [
		[true, true],
		[true, false],
		[false, true],
		[false, false],
	]) {
		await page.goto(submission);
		await titlePermission.setChecked(allowTitle);
		await photoPermission.setChecked(allowPhoto);
		const title = `Publication choices ${allowTitle}/${allowPhoto}`;
		expect((await submitTalk(page, title)).status()).toBe(201);
		expect(
			await db
				.prepare(
					'SELECT allow_talk_publication, allow_photo_publication FROM talks WHERE title = ?',
				)
				.bind(title)
				.first(),
		).toEqual({
			allow_talk_publication: Number(allowTitle),
			allow_photo_publication: Number(allowPhoto),
		});
	}
});

test('preserves a talk draft while an expired Turnstile token refreshes', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	const { id: pollId } = await openPoll(db);
	await skipFonts(page);
	await page.route(
		'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
		(route) =>
			route.fulfill({
				contentType: 'application/javascript',
				body: `window.turnstile = {
				render(element, options) {
					document.addEventListener('expire-test-token', options['expired-callback'], { once: true });
					this.verify = () => options.callback('test-' + options.cData);
					options.callback('expired-' + options.cData);
					return 'test-widget';
				},
				reset() {
					document.addEventListener('refresh-test-token', this.verify, { once: true });
				},
			};`,
			}),
	);

	await page.goto(new URL(`/submit-talk/${pollId}`, url).href);
	const title = 'A talk drafted before verification expired';
	const talkTitle = page.getByRole('textbox', { name: 'Talk title' });
	const speaker = page.getByRole('textbox', { name: 'Speaker name' });
	const submit = page.getByRole('button', { name: 'Submit talk', exact: true });
	await talkTitle.fill(title);
	await speaker.fill('Test Speaker');
	await expect(submit).toBeEnabled();

	await page.evaluate(() => document.dispatchEvent(new Event('expire-test-token')));
	await expect(submit).toBeDisabled();
	await expect(talkTitle).toHaveValue(title);
	await expect(speaker).toHaveValue('Test Speaker');

	await page.evaluate(() => document.dispatchEvent(new Event('refresh-test-token')));
	await expect(submit).toBeEnabled();
	const [response] = await Promise.all([
		page.waitForResponse(new URL('/api/submissions', url).href),
		submit.click(),
	]);
	expect(response.status()).toBe(201);
	await expect(page.getByRole('heading', { name: 'Talk Submitted' })).toBeVisible();
	const talks = await db
		.prepare(
			'SELECT talks.title FROM talks JOIN polls ON polls.event_id = talks.event_id WHERE polls.id = ?',
		)
		.bind(pollId)
		.all();
	expect(talks.results).toEqual([{ title }]);
});

test('retries the original talk exactly once after the rate limit expires', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	const { id } = await openPoll(db);
	await skipFonts(page);
	await stubTurnstile(page);
	const submission = new URL('/api/submissions', url).href;
	// Only the first response is simulated. The retry goes through the Worker and D1.
	await page.route(
		submission,
		(route) => route.fulfill({ status: 429, headers: { 'Retry-After': '7' } }),
		{ times: 1 },
	);
	const attempts = [];
	page.on('request', (request) => {
		if (request.url() === submission && request.method() === 'POST')
			attempts.push(request.postDataJSON());
	});
	const now = Date.now();
	await page.clock.install({ time: now - 60_000 });
	await page.clock.pauseAt(now);
	await page.goto(new URL(`/submit-talk/${id}`, url).href);
	await page.getByRole('textbox', { name: /Company name/ }).fill('Test Company');
	await page
		.getByRole('textbox', { name: /Social or website link/ })
		.fill('https://example.org/me');
	await page.getByRole('checkbox', { name: /post a photo of me/ }).uncheck();
	const title = 'Recovering a draft';
	expect((await submitTalk(page, title)).status()).toBe(429);
	const retry = page.getByRole('button', { name: 'Submit talk again' });
	const timer = page.getByRole('timer');
	await expect(timer).toHaveText('Try again in 7 seconds.');
	await expect(retry).toBeDisabled();
	await page.clock.runFor(6000);
	await expect(timer).toHaveText('Try again in 1 second.');
	await expect(retry).toBeDisabled();
	await page.clock.runFor(1000);
	await expect(timer).toHaveText('Try again now.');
	await expect(retry).toBeEnabled();
	expect(attempts).toHaveLength(1);

	const [response] = await Promise.all([page.waitForResponse(submission), retry.click()]);
	expect(response.status()).toBe(201);
	await expect(page.getByRole('heading', { name: 'Talk Submitted' })).toBeVisible();
	expect(attempts).toHaveLength(2);
	expect(attempts[1]).toEqual(attempts[0]);
	const { results } = await db
		.prepare(
			'SELECT title, company_name, social_url, allow_talk_publication, allow_photo_publication FROM talks',
		)
		.all();
	expect(results).toEqual([
		{
			title,
			company_name: 'Test Company',
			social_url: 'https://example.org/me',
			allow_talk_publication: 1,
			allow_photo_publication: 0,
		},
	]);
});

test('confirms a talk on retry when its successful response was lost', async ({ page, worker }) => {
	const { url, db } = worker;
	const { id: pollId } = await openPoll(db);
	await skipFonts(page);
	await stubTurnstile(page);
	const submission = new URL('/api/submissions', url).href;
	const title = 'A talk with a lost response';
	const savedTalks = async () =>
		(await db.prepare('SELECT title FROM talks WHERE title = ?').bind(title).all()).results;
	let initialStatus;
	await page.route(
		submission,
		async (route) => {
			initialStatus = (await route.fetch()).status();
			await route.abort('connectionreset');
		},
		{ times: 1 },
	);

	await page.goto(new URL(`/submit-talk/${pollId}`, url).href);
	await page.getByRole('textbox', { name: 'Talk title' }).fill(title);
	await page.getByRole('textbox', { name: 'Speaker name' }).fill('Test Speaker');
	const submit = page.getByRole('button', { name: 'Submit talk', exact: true });
	await submit.click();
	await expect(
		page.getByText('We couldn’t confirm your submission. Please try again.'),
	).toBeVisible();
	expect(initialStatus).toBe(201);
	expect(await savedTalks()).toEqual([{ title }]);
	await expect(page.getByRole('textbox', { name: 'Talk title' })).toHaveValue(title);

	const [retry] = await Promise.all([page.waitForResponse(submission), submit.click()]);
	expect(retry.status()).toBe(204);
	await expect(page.getByRole('heading', { name: 'Talk Submitted' })).toBeVisible();
	expect(await savedTalks()).toEqual([{ title }]);
});
