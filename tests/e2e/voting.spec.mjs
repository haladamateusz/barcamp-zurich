import { expect, test as base } from '@playwright/test';
import { openBallot, stubTurnstile, withVotingWorker } from './worker.mjs';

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
		expect(iconBox.y + iconBox.height).toBeLessThan(headingBox.y);
		for (const box of [iconBox, headingBox, ...(action ? [await action.boundingBox()] : [])]) {
			expect(box.x + box.width / 2).toBeCloseTo(viewport.width / 2, 0);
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

async function voteInBackground(browser, ballot, talk, socket, totalVotes) {
	const voter = await browser.newPage();
	try {
		await skipExternalFonts(voter);
		await voter.goto(ballot, { waitUntil: 'domcontentloaded' });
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
	const submission = new URL('/submit-talk', url).href;
	const form = page.locator('#talk-form');
	const now = Math.floor(Date.now() / 1000);
	const closedHeading = page.getByRole('heading', {
		name: 'Talk submissions are closed',
		exact: true,
	});
	await skipExternalFonts(page);
	await stubTurnstile(page);
	await page.goto(submission);
	await expectCenteredOutcome(page, closedHeading);
	expect(await db.prepare('SELECT COUNT(*) AS count FROM events').first()).toEqual({ count: 0 });

	const { results: events } = await db
		.prepare(
			`
			INSERT INTO events (title, starts_at, venue, address, published, talk_submissions_open)
			VALUES ('Past', ?1, 'Venue', 'Address', 1, 1),
			       ('Future', ?2, 'Venue', 'Address', 1, 1),
			       ('Unpublished', ?3, 'Venue', 'Address', 0, 1),
			       ('Today', ?3, 'Venue', 'Address', 1, 0)
			RETURNING id, title
		`,
		)
		.bind(now - 172_800, now + 172_800, now)
		.all();
	const today = events.find(({ title }) => title === 'Today').id;
	const setOpen = (open) =>
		db.prepare('UPDATE events SET talk_submissions_open = ? WHERE id = ?').bind(open, today).run();

	await page.reload();
	await expect(closedHeading).toBeVisible();
	await expect(form).toHaveCount(0);

	await setOpen(1);
	await page.reload({ waitUntil: 'domcontentloaded' });
	await expect(form.locator('[name="event_id"]')).toHaveValue(today);
	const staleForm = await form.evaluate((element) => Object.fromEntries(new FormData(element)));
	const endpoint = new URL('/api/submissions', url);
	const submit = (eventId) =>
		page.request.post(endpoint.href, {
			headers: { Origin: endpoint.origin },
			form: {
				...staleForm,
				event_id: eventId,
				title: 'A talk for today',
				speaker: 'Test Speaker',
				'cf-turnstile-response': 'test-' + staleForm.submission_key,
			},
		});

	for (const { id } of events.filter(({ id }) => id !== today)) {
		expect((await submit(id)).status()).toBe(409);
	}
	await setOpen(0);
	expect((await submit(today)).status()).toBe(409);
	expect(await db.prepare('SELECT COUNT(*) AS count FROM talks').first()).toEqual({ count: 0 });
	await setOpen(1);
	expect((await submit(today)).status()).toBe(201);
	expect(await db.prepare('SELECT event_id FROM talks').all()).toMatchObject({
		results: [{ event_id: today }],
	});
	expect(await db.prepare('SELECT COUNT(*) AS count FROM events').first()).toEqual({ count: 4 });
});

test('centers empty and unavailable ballot and submission pages', async ({ page, worker }) => {
	const { url, db } = worker;
	const missingPoll = '?poll=12345678-1234-4234-8234-123456789abc';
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

	await expectOutcome(`/vote${missingPoll}`, 404, 'Voting has closed', 'M12 6.5V12l3.5 2');
	await expectOutcome('/vote/results', 404, 'No ballot to display', 'm8 8 8 8m0-8-8 8');

	await db.prepare('ALTER TABLE events RENAME TO unavailable_events').run();
	await expectOutcome('/vote', 503, 'Voting has closed', 'M12 6.5V12l3.5 2');
	await expectOutcome('/submit-talk', 503, 'Talk submissions are closed', 'm8 8 8 8m0-8-8 8');
	await expectOutcome('/vote/results', 503, 'No ballot to display', 'm8 8 8 8m0-8-8 8');
});

test('submits talks, rate-limits the sixth submission, and animates live votes', async ({
	page,
	browser,
	worker,
}) => {
	const { url, db } = worker;
	const submission = new URL('/submit-talk', url).href;
	const rankings = page.getByRole('region', { name: 'Talk rankings' });
	const rows = rankings.getByRole('listitem');
	const promotedRow = rows.filter({ hasText: promoted });
	const total = page.locator('[data-total]');
	let ballot;
	let socket;
	await skipExternalFonts(page);

	await test.step('Start with no ballot and open one with no talks', async () => {
		await page.goto(new URL('/vote', url).href);
		await expect(page.getByRole('heading', { name: 'Voting has closed' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'View voting results' })).toHaveCount(0);
		const { id } = await openBallot(db);
		ballot = new URL(`/vote?poll=${id}`, url).href;
		await page.goto(ballot);
		await expect(page.getByText('There are no talks to vote for yet.')).toBeVisible();
	});

	await test.step('Accept five submissions and show the rate limit for the sixth', async () => {
		await stubTurnstile(page);
		await page.goto(submission, { waitUntil: 'domcontentloaded' });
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

	await test.step('Cast a ballot and open its live results', async () => {
		await page.goto(ballot);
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

	await test.step('Expand the bar and animate a promotion after background ballots', async () => {
		await voteInBackground(browser, ballot, promoted, socket, 3);
		await expect(total).toHaveText('3');
		await expect(page.getByText('3 votes cast', { exact: true })).toBeVisible();
		await expect(promotedRow.locator('[data-count]')).toHaveText('1 vote');
		expect((await settledMetrics(promotedRow)).share).toBeCloseTo(1 / 3);

		await watchPromotion(promotedRow);
		const snapshot = await voteInBackground(browser, ballot, promoted, socket, 4);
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

	await test.step('Center the closed ballot and its results link', async () => {
		const pollId = new URL(ballot).searchParams.get('poll');
		await db
			.prepare('UPDATE vote_polls SET closes_at = unixepoch() WHERE id = ?')
			.bind(pollId)
			.run();
		await page.context().clearCookies();
		await page.goto(ballot);
		await expect(page.getByRole('main').getByRole('paragraph')).toHaveCount(0);
		await expectCenteredOutcome(
			page,
			page.getByRole('heading', { name: 'Voting has closed' }),
			page.getByRole('link', { name: 'View voting results' }),
		);
	});

	await test.step('Hide the results link when the ballot event is on another date', async () => {
		const pollId = new URL(ballot).searchParams.get('poll');
		await db
			.prepare(
				'UPDATE events SET starts_at = starts_at - 172800 WHERE id = (SELECT event_id FROM vote_polls WHERE id = ?)',
			)
			.bind(pollId)
			.run();
		await page.reload();
		await expect(page.getByRole('link', { name: 'View voting results' })).toHaveCount(0);
		await expectCenteredOutcome(page, page.getByRole('heading', { name: 'Voting has closed' }));
	});
});

test('fits the ballot and rankings to the screen and keeps the last talk reachable after resizing', async ({
	page,
	worker,
}) => {
	const { url, db } = worker;
	await skipExternalFonts(page);
	const { id } = await openBallot(db);
	await db
		.prepare(
			`
		WITH RECURSIVE ranks(number) AS (
			SELECT 1 UNION ALL SELECT number + 1 FROM ranks WHERE number < 20
		)
		INSERT INTO talks (event_id, title, speaker_name, published)
		SELECT event_id, printf('Talk %02d', number), 'Test Speaker', 1
		FROM vote_polls CROSS JOIN ranks WHERE vote_polls.id = ?
	`,
		)
		.bind(id)
		.run();

	const viewports = [
		{ width: 1440, height: 1200 },
		{ width: 390, height: 650 },
	];
	await page.setViewportSize(viewports[0]);
	await page.goto(new URL(`/vote?poll=${id}`, url).href);
	const choices = page.getByRole('region', { name: 'Talks on this ballot' });
	const voteButton = page.getByRole('button', { name: 'Vote', exact: true });
	await expect(choices).toHaveAttribute('data-virtual');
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
	await page.goto(new URL(`/vote/results?poll=${id}`, url).href);
	const rankings = page.getByRole('region', { name: 'Talk rankings' });
	await expect(rankings).toHaveAttribute('data-virtual');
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
