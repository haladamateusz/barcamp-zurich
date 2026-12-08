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
		await expect(page.getByText('There is no ballot to display.')).toBeVisible();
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
			await expect(page.getByRole('heading', { name: 'Talk Submitted' })).toBeVisible();
			await page.getByRole('link', { name: 'Submit another talk' }).click();
		}
		const response = await submitTalk(page, rejected);
		expect(response.status()).toBe(429);
		expect(response.headers()['retry-after']).toBe('60');
		await expect(page.getByRole('heading', { name: 'Too many requests.' })).toBeVisible();
		await expect(page.getByRole('timer')).toHaveText(/Try again in \d+ seconds?\./);
		await expect(page.getByRole('button', { name: 'Submit talk again' })).toBeDisabled();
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
