import { Buffer } from 'node:buffer';
import { setTimeout } from 'node:timers/promises';
import { expect, test as base } from '@playwright/test';
import { addPollTalks, openPoll, stubTurnstile, withVotingWorker } from './worker.mjs';

const test = base.extend({
	// eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring for fixture dependencies.
	worker: async ({}, use, testInfo) => withVotingWorker(use, testInfo),
});

const titles = [
	'Accessible maps',
	'Building offline apps',
	'CSS for print',
	'Debugging async code',
	'Event-driven design',
];
const [first, second, , , promoted] = titles;
const rejected = 'Rejected sixth talk';

function skipExternalFonts(page) {
	return page.route('https://fonts.googleapis.com/**', (route) => route.abort());
}

async function expectCenteredOutcome(page, heading, action) {
	const originalViewport = page.viewportSize();
	const main = page.getByRole('main');
	await expect(heading).toBeVisible();
	await expect(heading).toHaveCSS('text-align', 'center');
	for (const viewport of [
		{ width: 390, height: 650 },
		{ width: 1440, height: 900 },
	]) {
		await page.setViewportSize(viewport);
		const { first, last, top, height, topPadding } = await main.evaluate((element) => {
			const items = Array.from(element.children).filter((child) => child.getClientRects().length);
			const bounds = element.getBoundingClientRect();
			return {
				first: items[0].getBoundingClientRect().top,
				last: items.at(-1).getBoundingClientRect().bottom,
				top: bounds.top,
				height: bounds.height,
				topPadding: Number.parseFloat(getComputedStyle(element).paddingTop),
			};
		});
		const desktopOffset = viewport.width >= 1024 ? viewport.height * 0.15 : 0;
		expect((first + last) / 2).toBeCloseTo(top + (height + topPadding - 32) / 2 - desktopOffset, 0);
		const icon = main.locator('svg:visible');
		const headingLabel = heading.locator(':scope > span');
		const headingBox = await ((await headingLabel.count()) ? headingLabel : heading).boundingBox();
		const iconBox = await icon.boundingBox();
		const pageWidth = await page.locator('body').evaluate((body) => body.clientWidth);
		expect(iconBox.y + iconBox.height).toBeLessThan(headingBox.y);
		for (const box of [iconBox, headingBox, ...(action ? [await action.boundingBox()] : [])]) {
			expect(box.x + box.width / 2).toBeCloseTo(pageWidth / 2, 0);
		}
	}
	await page.setViewportSize(originalViewport);
}

async function submitTalk(page, title) {
	await page.getByRole('textbox', { name: 'Talk title' }).fill(title);
	await page.getByRole('textbox', { name: 'Speaker name' }).fill('Test Speaker');
	const [response] = await Promise.all([
		page.waitForResponse(
			(response) =>
				new URL(response.url()).pathname === '/api/submissions' &&
				response.request().method() === 'POST',
		),
		page.getByRole('button', { name: 'Submit talk', exact: true }).click(),
	]);
	return response;
}

async function castVote(page, ...talks) {
	for (const talk of talks)
		await page.getByRole('checkbox', { name: `${talk} Test Speaker`, exact: true }).check();
	await page.getByRole('button', { name: 'Vote', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
}

async function voteInBackground(browser, poll, talk, socket, totalVotes) {
	const voter = await browser.newPage();
	try {
		await skipExternalFonts(voter);
		await voter.goto(poll, { waitUntil: 'domcontentloaded' });
		const [frame] = await Promise.all([
			socket.waitForEvent('framereceived', {
				predicate: ({ payload }) => JSON.parse(String(payload)).totalVotes === totalVotes,
			}),
			castVote(voter, talk),
		]);
		return JSON.parse(String(frame.payload));
	} finally {
		await voter.close();
	}
}

async function watchPromotion(row) {
	await row.evaluate((slot) => {
		const card = slot.firstElementChild;
		const fill = card.querySelector('[data-fill]');
		const total = document.querySelector('[data-total]');
		const before = {
			top: card.getBoundingClientRect().top,
			width: fill.getBoundingClientRect().width,
		};
		window.promotion = new Promise((resolve) => {
			const observer = new MutationObserver(() => {
				observer.disconnect();
				const rank = card.getAnimations()[0];
				const bar = fill.getAnimations()[0];
				if (!rank || !bar) {
					resolve({ rankAnimated: !!rank, barAnimated: !!bar });
					return;
				}
				// Sample the rendered midpoint before either short animation can finish.
				for (const animation of [rank, bar]) {
					animation.pause();
					animation.currentTime = animation.effect.getTiming().duration / 2;
				}
				const midpoint = {
					top: card.getBoundingClientRect().top,
					width: fill.getBoundingClientRect().width,
				};
				for (const animation of [rank, bar]) animation.play();
				resolve({ rankAnimated: true, barAnimated: true, before, midpoint });
			});
			observer.observe(total, { childList: true });
		});
	});
}

async function settledMetrics(row) {
	return row.evaluate(async (slot) => {
		await Promise.all(slot.getAnimations({ subtree: true }).map((animation) => animation.finished));
		const card = slot.firstElementChild;
		const fill = card.querySelector('[data-fill]');
		const width = fill.getBoundingClientRect().width;
		return { top: card.getBoundingClientRect().top, width, share: width / fill.offsetWidth };
	});
}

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
	await skipExternalFonts(page);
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

	await skipExternalFonts(page);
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

test('centers empty and unavailable poll and submission pages', async ({ page, worker }) => {
	const { url, db } = worker;
	const missingPoll = '12345678-1234-4234-8234-123456789abc';
	await skipExternalFonts(page);

	async function expectOutcome(path, status, heading, iconPath) {
		const response = await page.goto(new URL(path, url).href);
		expect(response.status()).toBe(status);
		const main = page.getByRole('main');
		await expect(main.getByRole('heading')).toHaveCount(1);
		await expect(main.getByRole('paragraph')).toHaveCount(0);
		await expect(main.locator('svg path')).toHaveAttribute('d', iconPath);
		await expectCenteredOutcome(page, main.getByRole('heading', { name: heading, exact: true }));
	}

	await expectOutcome(`/vote/${missingPoll}`, 404, 'Voting has closed', 'M12 6.5V12l3.5 2');
	await expectOutcome(
		`/vote/${missingPoll}/results`,
		404,
		'No poll to display',
		'm8 8 8 8m0-8-8 8',
	);

	await db.prepare('ALTER TABLE events RENAME TO unavailable_events').run();
	await expectOutcome(`/vote/${missingPoll}`, 503, 'Voting has closed', 'M12 6.5V12l3.5 2');
	await expectOutcome(
		`/submit-talk/${missingPoll}`,
		503,
		'Talk submissions are closed',
		'm8 8 8 8m0-8-8 8',
	);
	await expectOutcome(
		`/vote/${missingPoll}/results`,
		503,
		'No poll to display',
		'm8 8 8 8m0-8-8 8',
	);
});

test('redirects legacy links and keeps a legacy vote scoped to its original poll', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	const startsAt = new Date();
	const day = new Intl.DateTimeFormat('en-CA', {
		timeZone: 'Europe/Zurich',
		dateStyle: 'short',
	}).format(startsAt);
	const { id: original } = await openPoll(db, startsAt);
	const { id: second } = await openPoll(db, startsAt);
	const [oldTalk] = await addPollTalks(db, original, 'Original talk');
	await db
		.prepare(
			`INSERT INTO talks (event_id, speaker_id, title)
		 SELECT polls.event_id, talks.speaker_id, 'Second poll talk'
		 FROM polls JOIN talks ON talks.id = ? WHERE polls.id = ?`,
		)
		.bind(oldTalk, second)
		.run();
	await db.prepare('UPDATE polls SET legacy_voter_day = ? WHERE id = ?').bind(day, original).run();
	await skipExternalFonts(page);
	await page.goto(new URL(`/vote/${original}`, url).href);
	const cookie = (await page.context().cookies()).find(
		({ name }) => name === `__Host-barcamp-vote-${day}`,
	);
	expect(cookie).toBeDefined();
	const hash = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(`${day}:${cookie.value}`),
	);
	await db
		.prepare('INSERT INTO votes (poll_id, voter_hash, talk_id) VALUES (?, ?, ?)')
		.bind(original, Buffer.from(hash).toString('hex'), oldTalk)
		.run();

	await page.goto(new URL(`/vote?poll=${original}`, url).href);
	await expect(page).toHaveURL(new URL(`/vote/${original}`, url).href);
	await expect(page.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
	await page.goto(new URL(`/vote/results?poll=${original}`, url).href);
	await expect(page).toHaveURL(new URL(`/vote/${original}/results`, url).href);
	await expect(page.getByText('1 vote cast', { exact: true })).toBeVisible();

	await page.goto(new URL(`/vote/${second}`, url).href);
	await page.getByRole('checkbox', { name: /Second poll talk/ }).check();
	await page.getByRole('button', { name: 'Vote', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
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

test('saves both publication choices independently in D1', async ({ page, worker }) => {
	const { url, db } = worker;
	const { id: pollId } = await openPoll(db);
	await skipExternalFonts(page);
	await stubTurnstile(page);
	const submission = new URL(`/submit-talk/${pollId}`, url).href;
	const titlePermission = page.getByRole('checkbox', { name: /feature my talk title and name/ });
	const photoPermission = page.getByRole('checkbox', { name: /post a photo of me/ });

	await page.goto(submission);
	const website = page.getByRole('textbox', { name: /Social or website link/ });
	await website.fill('http://example.com');
	expect((await submitTalk(page, 'Invalid link test')).status()).toBe(400);
	await expect(page.getByRole('alert')).toHaveText('Check the highlighted fields and try again.');
	await expect(website).toHaveAccessibleDescription('Enter an HTTPS link of up to 500 characters.');
	await expect(website).toBeFocused();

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

test('submits talks, rate-limits the sixth submission, and animates live votes', async ({
	page,
	browser,
	worker,
}) => {
	const { url, db } = worker;
	const rankings = page.getByRole('region', { name: 'Talk rankings' });
	const rows = rankings.getByRole('listitem');
	const promotedRow = rows.filter({ hasText: promoted });
	const total = page.locator('[data-total]');
	let poll;
	let submission;
	let socket;
	await skipExternalFonts(page);

	await test.step('Start with no poll and open one with no talks', async () => {
		await page.goto(new URL('/vote', url).href);
		await expect(page.getByText('Open a poll link to continue.')).toBeVisible();
		await expect(page.getByRole('link', { name: 'View voting results' })).toHaveCount(0);
		const { id } = await openPoll(db);
		poll = new URL(`/vote/${id}`, url).href;
		submission = new URL(`/submit-talk/${id}`, url).href;
		await page.goto(poll);
		await expect(page.getByText('There are no talks to vote for yet.')).toBeVisible();
	});

	await test.step('Accept five submissions and show the rate limit for the sixth', async () => {
		await stubTurnstile(page);
		await page.goto(submission, { waitUntil: 'domcontentloaded' });
		// Miniflare resets the submission counter at each wall-clock minute boundary.
		const timeLeftInWindow = 60_000 - (Date.now() % 60_000);
		if (timeLeftInWindow < 10_000) await setTimeout(timeLeftInWindow);
		for (const title of titles) {
			const response = await submitTalk(page, title);
			expect(response.status()).toBe(201);
			const successHeading = page.getByRole('heading', { name: 'Talk Submitted' });
			const submitAnother = page.getByRole('link', { name: 'Submit another talk' });
			if (title === first) await expectCenteredOutcome(page, successHeading, submitAnother);
			else await expect(successHeading).toBeVisible();
			await submitAnother.click();
		}
		const response = await submitTalk(page, rejected);
		expect(response.status()).toBe(429);
		expect(response.headers()['retry-after']).toBe('60');
		const retry = page.getByRole('button', { name: 'Submit talk again' });
		await expectCenteredOutcome(
			page,
			page.getByRole('heading', { name: 'Too many requests.' }),
			retry,
		);
		await expect(page.getByRole('timer')).toHaveText(/Try again in \d+ seconds?\./);
		await expect(retry).toBeDisabled();
	});

	await test.step('Vote in the poll and open its live results', async () => {
		await page.goto(poll);
		await expect(page.getByRole('checkbox')).toHaveCount(5);
		await expect(page.getByText(rejected)).toHaveCount(0);
		await expect(page.getByRole('main')).toHaveCSS('padding-block-end', '64px');
		await castVote(page, first, second);

		[socket] = await Promise.all([
			page.waitForEvent('websocket', (ws) => new URL(ws.url()).pathname === '/vote/results/live'),
			page.getByRole('link', { name: 'View voting results' }).click(),
		]);
		await expect(page.getByRole('heading', { name: 'Live voting results' })).toBeVisible();
		await expect(rows).toHaveCount(5);
		await expect(total).toHaveText('2');
		await expect(rows.nth(0)).toContainText(first);
		await expect(rows.nth(1)).toContainText(second);
		await expect(promotedRow.locator('[data-count]')).toHaveText('0 votes');
	});

	await test.step('Expand the bar and animate a promotion after background votes', async () => {
		await voteInBackground(browser, poll, promoted, socket, 3);
		await expect(total).toHaveText('3');
		await expect(page.getByText('3 votes cast', { exact: true })).toBeVisible();
		await expect(promotedRow.locator('[data-count]')).toHaveText('1 vote');
		expect((await settledMetrics(promotedRow)).share).toBeCloseTo(1 / 3);

		await watchPromotion(promotedRow);
		const snapshot = await voteInBackground(browser, poll, promoted, socket, 4);
		expect(snapshot.talks[0]).toMatchObject({ title: promoted, votes: 2 });
		const motion = await page.evaluate(() => window.promotion);
		expect(motion).toMatchObject({ rankAnimated: true, barAnimated: true });
		await expect(total).toHaveText('4');
		await expect(rows.first()).toContainText(promoted);
		await expect(promotedRow.locator('[data-count]')).toHaveText('2 votes');
		const settled = await settledMetrics(promotedRow);
		expect(settled.share).toBeCloseTo(0.5);
		expect(motion.midpoint.top).toBeLessThan(motion.before.top);
		expect(motion.midpoint.top).toBeGreaterThan(settled.top);
		expect(motion.midpoint.width).toBeGreaterThan(motion.before.width);
		expect(motion.midpoint.width).toBeLessThan(settled.width);
	});

	await test.step('Center the closed poll and its results link', async () => {
		const pollId = new URL(poll).pathname.split('/').pop();
		await page.context().clearCookies();
		await page.goto(poll);
		const talk = await page.getByRole('checkbox').first().getAttribute('value');
		await db.prepare('UPDATE polls SET voting_open = 0 WHERE id = ?').bind(pollId).run();
		const staleVote = await page.request.post(poll, {
			headers: { origin: new URL(poll).origin },
			form: { talk },
		});
		expect(staleVote.status()).toBe(409);
		await page.reload();
		await expect(page.getByRole('main').getByRole('paragraph')).toHaveCount(0);
		await expectCenteredOutcome(
			page,
			page.getByRole('heading', { name: 'Voting has closed' }),
			page.getByRole('link', { name: 'View voting results' }),
		);
	});

	await test.step('Keep the results link when the poll event is rescheduled', async () => {
		const pollId = new URL(poll).pathname.split('/').pop();
		await db
			.prepare(
				'UPDATE events SET starts_at = starts_at - 172800 WHERE id = (SELECT event_id FROM polls WHERE id = ?)',
			)
			.bind(pollId)
			.run();
		await page.reload();
		await expect(page.getByRole('link', { name: 'View voting results' })).toHaveAttribute(
			'href',
			`/vote/${pollId}/results`,
		);
	});
});

test('fits the poll and rankings to the screen and keeps the last talk reachable after resizing', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	await skipExternalFonts(page);
	const { id } = await openPoll(db);
	const speaker = await db
		.prepare("INSERT INTO speakers (name) VALUES ('Test Speaker') RETURNING id")
		.first();
	await db
		.prepare(
			`
		WITH RECURSIVE ranks(number) AS (
			SELECT 1 UNION ALL SELECT number + 1 FROM ranks WHERE number < 20
		)
		INSERT INTO talks (event_id, title, speaker_id, published)
		SELECT event_id, printf('Talk %02d', number), ?, 1
		FROM polls CROSS JOIN ranks WHERE polls.id = ?
	`,
		)
		.bind(speaker.id, id)
		.run();

	const viewports = [
		{ width: 1440, height: 1200 },
		{ width: 390, height: 650 },
	];
	await page.setViewportSize(viewports[0]);
	await page.goto(new URL(`/vote/${id}`, url).href);
	const choices = page.getByRole('region', { name: 'Talks on this poll' });
	const voteButton = page.getByRole('button', { name: 'Vote', exact: true });
	await expect(choices).toHaveAttribute('data-virtual');
	await expect(choices).toHaveAttribute('tabindex', '0');
	await expect(choices).toHaveCSS('scrollbar-gutter', 'stable');
	await expect(choices).toHaveCSS('scroll-snap-type', 'none');
	await expect(
		choices.getByRole('checkbox', { name: 'Talk 06 Test Speaker', exact: true }),
	).toBeInViewport();

	for (const viewport of viewports) {
		await page.setViewportSize(viewport);
		await expect
			.poll(async () => {
				const box = await voteButton.boundingBox();
				return viewport.height - (box.y + box.height);
			})
			.toBeCloseTo(64, 0);
	}

	const choicesBox = await choices.boundingBox();
	const voteBox = await voteButton.boundingBox();
	expect(voteBox.x).toBeCloseTo(choicesBox.x, 0);
	expect(voteBox.width).toBeCloseTo(choicesBox.width, 0);

	await choices
		.getByRole('checkbox', { name: 'Talk 01 Test Speaker', exact: true })
		.press('ArrowUp');
	const lastChoice = choices.getByRole('checkbox', { name: 'Talk 20 Test Speaker', exact: true });
	await expect(lastChoice).toBeFocused();
	await expect(lastChoice).toBeInViewport({ ratio: 1 });

	await page.setViewportSize(viewports[0]);
	await page.goto(new URL(`/vote/${id}/results`, url).href);
	const rankings = page.getByRole('region', { name: 'Talk rankings' });
	await expect(rankings).toHaveAttribute('data-virtual');
	await expect(rankings).toHaveAttribute('tabindex', '0');
	await expect(rankings).toHaveCSS('scrollbar-gutter', 'stable');
	await expect(rankings).toHaveCSS('scroll-snap-type', 'none');
	await expect(rankings.getByText('Talk 06', { exact: true })).toBeInViewport();
	const heading = page.getByRole('heading', { name: 'Live voting results' });
	const voteCount = page.getByText('0 votes cast', { exact: true });

	for (const viewport of viewports) {
		await page.setViewportSize(viewport);
		const headingBox = await heading.boundingBox();
		const countBox = await voteCount.boundingBox();
		expect(countBox.x).toBeGreaterThan(headingBox.x + headingBox.width);
		expect(countBox.y).toBeLessThan(headingBox.y + headingBox.height);
		await expect
			.poll(async () => {
				const box = await rankings.boundingBox();
				return viewport.height - (box.y + box.height);
			})
			.toBeCloseTo(64, 0);
	}

	await rankings.focus();
	await page.keyboard.press('End');
	await expect(rankings.getByText('Talk 20', { exact: true })).toBeInViewport({ ratio: 1 });
});

test('records one ballot per browser and rejects a mixed-event ballot atomically', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	const { id: pollId } = await openPoll(db);
	const [firstTalk, secondTalk, thirdTalk] = await addPollTalks(
		db,
		pollId,
		'First choice',
		'Second choice',
		'Third choice',
	);
	const otherEvent = await db
		.prepare(
			"INSERT INTO events (title, starts_at, venue_id, public) SELECT 'Another Barcamp', starts_at + 86400, venue_id, 1 FROM events WHERE id = (SELECT event_id FROM polls WHERE id = ?) RETURNING id",
		)
		.bind(pollId)
		.first();
	const foreignTalk = await db
		.prepare(
			"INSERT INTO talks (event_id, title, speaker_id) SELECT ?, 'Another event talk', speaker_id FROM talks WHERE id = ? RETURNING id",
		)
		.bind(otherEvent.id, firstTalk)
		.first();
	const poll = new URL(`/vote/${pollId}`, url).href;
	const votes = async () =>
		(
			await db
				.prepare('SELECT talk_id FROM votes WHERE poll_id = ? ORDER BY choice_number')
				.bind(pollId)
				.all()
		).results;
	const submit = (tab, ...talks) =>
		tab.request.post(poll, {
			headers: { origin: url.origin, 'content-type': 'application/x-www-form-urlencoded' },
			data: new URLSearchParams(talks.map((talk) => ['talk', talk])).toString(),
			maxRedirects: 0,
		});

	await skipExternalFonts(page);
	await page.goto(poll);
	const secondTab = await page.context().newPage();
	await skipExternalFonts(secondTab);
	await secondTab.goto(poll);

	const invalid = await submit(page, firstTalk, foreignTalk.id);
	expect(invalid.status()).toBe(400);
	expect(await votes()).toEqual([]);

	// Both tabs have the same voter cookie and submit before either sees confirmation.
	const duplicate = await Promise.all([
		submit(page, firstTalk, secondTalk),
		submit(secondTab, firstTalk, secondTalk),
	]);
	expect(duplicate.map((response) => response.status())).toEqual([303, 303]);
	expect(await votes()).toEqual([{ talk_id: firstTalk }, { talk_id: secondTalk }]);
	expect((await submit(secondTab, thirdTalk)).status()).toBe(303);
	expect(await votes()).toEqual([{ talk_id: firstTalk }, { talk_id: secondTalk }]);
	await secondTab.reload();
	await expect(secondTab.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
});

test('preserves a talk draft while an expired Turnstile token refreshes', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	const { id: pollId } = await openPoll(db);
	await skipExternalFonts(page);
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

test('confirms a talk on retry when its successful response was lost', async ({ page, worker }) => {
	const { url, db } = worker;
	const { id: pollId } = await openPoll(db);
	await skipExternalFonts(page);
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

test('catches up over HTTP after a results socket drops and resumes live updates', async ({
	page,
	browser,
	worker,
}) => {
	const { url, db } = worker;
	const { id } = await openPoll(db);
	await addPollTalks(db, id, 'A live talk');
	const poll = new URL(`/vote/${id}`, url).href;
	const results = new URL(`/vote/${id}/results`, url).href;
	const isLive = (address) => address.pathname === '/vote/results/live';
	let connection;
	let disconnected;
	let offline = false;
	let snapshot;
	await skipExternalFonts(page);
	await page.routeWebSocket(isLive, async (client) => {
		if (offline) {
			await client.close({ code: 1011 });
			return;
		}
		const server = client.connectToServer();
		const active = { client, server };
		server.onMessage((message) => {
			if (active === disconnected) return;
			connection = active;
			snapshot = JSON.parse(String(message));
			client.send(message);
		});
	});

	await page.goto(results);
	const total = page.locator('[data-total]');
	await expect.poll(() => snapshot?.totalVotes).toBe(0);
	disconnected = connection;
	offline = true;
	await Promise.all([
		disconnected.client.close({ code: 1011 }),
		disconnected.server.close({ code: 1011 }),
	]);
	await expect(page.getByRole('status')).toHaveText('Reconnecting to live results…');

	const voter = await browser.newPage();
	try {
		await skipExternalFonts(voter);
		await voter.goto(poll);
		await Promise.all([
			page.waitForResponse(
				async (response) =>
					isLive(new URL(response.url())) &&
					response.ok() &&
					(await response.json()).totalVotes === 1,
			),
			castVote(voter, 'A live talk'),
		]);
		await expect(total).toHaveText('1');
		expect(snapshot.totalVotes).toBe(0);

		await page.route(isLive, (route) => route.abort());
		offline = false;
		await expect.poll(() => connection !== disconnected).toBe(true);
		await voter.context().clearCookies();
		await voter.reload();
		await castVote(voter, 'A live talk');
		await expect.poll(() => snapshot.totalVotes).toBe(2);
		await expect(total).toHaveText('2');
		await expect(page.getByRole('status')).toBeEmpty();
	} finally {
		await voter.close();
	}
});
