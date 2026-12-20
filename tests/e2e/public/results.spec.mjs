import { expect } from '@playwright/test';
import { setTimeout } from 'node:timers/promises';
import { test, stubTurnstile } from '../fixtures/worker.mjs';
import {
	addPollTalks,
	expectCenteredOutcome,
	openPoll,
	skipFonts,
	submitTalk,
} from '../fixtures/helpers.mjs';

const titles = [
	'Accessible maps',
	'Building offline apps',
	'CSS for print',
	'Debugging async code',
	'Event-driven design',
];
const [first, second, , , promoted] = titles;
const rejected = 'Rejected sixth talk';

async function castVote(page, ...talks) {
	for (const talk of talks)
		await page.getByRole('checkbox', { name: `${talk} Test Speaker`, exact: true }).check();
	await page.getByRole('button', { name: 'Vote', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Vote Recorded' })).toBeVisible();
}

async function voteInBackground(browser, poll, talk, socket, totalVotes) {
	const voter = await browser.newPage();
	try {
		await skipFonts(voter);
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
	await skipFonts(page);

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
	await skipFonts(page);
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
		await skipFonts(voter);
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
